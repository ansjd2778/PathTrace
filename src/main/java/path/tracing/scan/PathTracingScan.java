package path.tracing.scan;

import net.fabricmc.fabric.api.event.lifecycle.v1.ServerChunkEvents;
import net.fabricmc.fabric.api.event.lifecycle.v1.ServerTickEvents;
import net.fabricmc.fabric.api.networking.v1.PacketByteBufs;
import net.fabricmc.fabric.api.networking.v1.PlayerLookup;
import net.fabricmc.fabric.api.networking.v1.ServerPlayNetworking;
import net.minecraft.network.FriendlyByteBuf;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.level.chunk.LevelChunk;
import path.tracing.PathTracing;

import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicReference;

public class PathTracingScan {

    public static final org.slf4j.Logger LOGGER = PathTracing.LOGGER;

    public static final ResourceLocation PACKET_LAYER_DATA = PathTracing.id("layer_data");
    public static final ResourceLocation PACKET_LAYER_REQUEST = PathTracing.id("layer_request");
    public static final ResourceLocation PACKET_SCAN_STATUS = PathTracing.id("scan_status");
    public static final ResourceLocation PACKET_SET_LAYER = PathTracing.id("set_layer");

    private static final AtomicReference<ScanData> SERVER_SCAN_DATA = new AtomicReference<>();
    private static final AtomicReference<WorldScanner> WORLD_SCANNER = new AtomicReference<>();

    private static final Deque<ChunkScanJob> pendingChunkScanJobs = new ArrayDeque<>();
    private static final Set<Long> pendingChunkKeys = new HashSet<>();
    private static final int MAX_PENDING_CHUNKS = 4096;
    private static final int SCAN_COLUMNS_PER_TICK = 8;

    private static ServerLevel overworld;

    public static void init() {
        SERVER_SCAN_DATA.set(new ScanData());
        WORLD_SCANNER.set(new WorldScanner(SERVER_SCAN_DATA.get()));

        ServerChunkEvents.CHUNK_LOAD.register((world, chunk) -> {
            if (world.dimension() == ServerLevel.OVERWORLD) {
                long key = chunk.getPos().toLong();
                if (pendingChunkKeys.add(key)) {
                    while (pendingChunkScanJobs.size() >= MAX_PENDING_CHUNKS) {
                        ChunkScanJob dropped = pendingChunkScanJobs.poll();
                        if (dropped != null) pendingChunkKeys.remove(dropped.key());
                    }
                    pendingChunkScanJobs.offer(new ChunkScanJob(world, chunk.getPos().x, chunk.getPos().z, key));
                }
            }
        });

        ServerTickEvents.END_SERVER_TICK.register(server -> {
            overworld = server.overworld();
            WorldScanner scanner = WORLD_SCANNER.get();
            if (scanner != null && overworld != null) {
                processChunkJobs();
                broadcastScanStatus();
            }
        });

        ServerPlayNetworking.registerGlobalReceiver(PACKET_LAYER_REQUEST, (server, player, handler, buf, responseSender) -> {
            int requestedY = buf.readInt();
            int requestId = buf.readableBytes() >= 16 ? buf.readInt() : 0;
            int centerX = buf.readableBytes() >= 12 ? buf.readInt() : player.getBlockX();
            int centerZ = buf.readableBytes() >= 8 ? buf.readInt() : player.getBlockZ();
            int radius = buf.readableBytes() >= 4 ? buf.readInt() : 256;
            server.execute(() -> sendLayerDataToPlayer(player, requestedY, requestId, centerX, centerZ, radius));
        });
    }

    private static boolean processChunkJobs() {
        ChunkScanJob job = pendingChunkScanJobs.peek();
        if (job == null) return false;
        LevelChunk loaded = job.level.getChunkSource().getChunkNow(job.chunkX, job.chunkZ);
        if (loaded == null || incrementalScanChunk(loaded, job)) {
            pendingChunkScanJobs.poll();
            pendingChunkKeys.remove(job.key);
        }
        return true;
    }

    private static boolean incrementalScanChunk(LevelChunk chunk, ChunkScanJob job) {
        try {
            int chunkX = chunk.getPos().x;
            int chunkZ = chunk.getPos().z;

            if (Math.abs(chunkX) > ScanData.getScanRadius() / 16
                || Math.abs(chunkZ) > ScanData.getScanRadius() / 16) {
                return true;
            }

            ScanData data = SERVER_SCAN_DATA.get();
            if (data == null) return true;

            int worldStartX = chunkX * 16;
            int worldStartZ = chunkZ * 16;
            int minY = ScanData.getMinY();
            int maxY = ScanData.getMaxY();

            net.minecraft.core.BlockPos.MutableBlockPos mutablePos =
                new net.minecraft.core.BlockPos.MutableBlockPos();

            int endColumn = Math.min(256, job.nextColumn + SCAN_COLUMNS_PER_TICK);
            for (int column = job.nextColumn; column < endColumn; column++) {
                    int worldX = worldStartX + column / 16;
                    int worldZ = worldStartZ + column % 16;

                    for (int y = maxY; y >= minY; y--) {
                        int sectionY = y >> 4;
                        if (chunk.getSectionIndexFromSectionY(sectionY) < 0) {
                            y = (sectionY << 4) - 1;
                            continue;
                        }
                        mutablePos.set(worldX, y, worldZ);
                        net.minecraft.world.level.block.state.BlockState state = chunk.getBlockState(mutablePos);
                        if (BlockColorResolver.isTargetBlock(state)) {
                            int color = BlockColorResolver.getColor(state);
                            data.setBlockColor(worldX, y, worldZ, color);
                        } else {
                            data.setBlockColor(worldX, y, worldZ, 0);
                        }
                    }
            }
            job.nextColumn = endColumn;
            return endColumn >= 256;
        } catch (Exception e) {
            LOGGER.warn("[Scanner] 增量扫描失败: {}", e.getMessage());
            return true;
        }
    }

    public static ScanData getServerScanData() {
        return SERVER_SCAN_DATA.get();
    }

    public static WorldScanner getWorldScanner() {
        return WORLD_SCANNER.get();
    }

    private static void sendLayerDataToPlayer(ServerPlayer player, int y, int requestId,
                                              int centerX, int centerZ, int requestedRadius) {
        ScanData data = SERVER_SCAN_DATA.get();
        if (data == null) return;
        if (y < ScanData.getMinY() || y > ScanData.getMaxY()) return;

        int radius = Math.max(32, Math.min(512, requestedRadius));
        ConcurrentHashMap<Long, Integer> layer = data.getLayerData(y);
        List<Map.Entry<Long, Integer>> visible = new ArrayList<>();
        for (var entry : layer.entrySet()) {
            int worldX = ScanData.keyToX(entry.getKey());
            int worldZ = ScanData.keyToZ(entry.getKey());
            if (Math.abs(worldX - centerX) <= radius && Math.abs(worldZ - centerZ) <= radius) visible.add(entry);
        }

        final int packetEntries = 20000;
        int offset = 0;
        do {
            int count = Math.min(packetEntries, visible.size() - offset);
            FriendlyByteBuf out = PacketByteBufs.create();
            out.writeInt(y);
            out.writeInt(requestId);
            out.writeBoolean(offset == 0);
            out.writeBoolean(offset + count >= visible.size());
            out.writeInt(count);
            for (int i = 0; i < count; i++) {
                var entry = visible.get(offset + i);
                out.writeInt(ScanData.keyToX(entry.getKey()));
                out.writeInt(ScanData.keyToZ(entry.getKey()));
                out.writeInt(entry.getValue());
            }
            try {
                ServerPlayNetworking.send(player, PACKET_LAYER_DATA, out);
            } catch (Exception e) {
                LOGGER.warn("[Scanner] 图层数据发送失败: {}", e.getMessage());
                break;
            }
            offset += count;
        } while (offset < visible.size());
    }

    private static int lastBroadcastTick = 0;

    private static void broadcastScanStatus() {
        lastBroadcastTick++;
        if (lastBroadcastTick < 120) return;
        lastBroadcastTick = 0;

        WorldScanner scanner = WORLD_SCANNER.get();
        if (scanner == null || overworld == null) return;

        for (ServerPlayer player : PlayerLookup.all(overworld.getServer())) {
            try {
                FriendlyByteBuf buf = PacketByteBufs.create();
                buf.writeFloat(scanner.getScanProgress());
                buf.writeInt(scanner.getScanCycleCount());
                buf.writeInt(scanner.getCurrentChunkX());
                buf.writeInt(scanner.getCurrentChunkZ());
                ServerPlayNetworking.send(player, PACKET_SCAN_STATUS, buf);
            } catch (Exception ignored) {
            }
        }
    }

    private static final class ChunkScanJob {
        private final ServerLevel level;
        private final int chunkX;
        private final int chunkZ;
        private final long key;
        private int nextColumn;

        private ChunkScanJob(ServerLevel level, int chunkX, int chunkZ, long key) {
            this.level = level;
            this.chunkX = chunkX;
            this.chunkZ = chunkZ;
            this.key = key;
        }

        private long key() { return key; }
    }
}
