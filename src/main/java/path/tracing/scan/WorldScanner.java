package path.tracing.scan;

import net.minecraft.core.BlockPos;
import net.minecraft.core.SectionPos;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.level.ChunkPos;
import net.minecraft.world.level.chunk.LevelChunk;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.chunk.ChunkStatus;

import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

public class WorldScanner {

    private static final int CHUNK_SIZE = 16;
    private static final int SCAN_CHUNKS_PER_BATCH = 1;
    private static final int TICK_INTERVAL = 20;
    private static final int TOTAL_SCAN_RADIUS_CHUNKS = ScanData.getScanRadius() / CHUNK_SIZE;

    private final ScanData scanData;
    private final AtomicInteger currentChunkX;
    private final AtomicInteger currentChunkZ;
    private final AtomicLong lastScanStartTime;
    private final AtomicInteger scanCycleCount;
    private final AtomicInteger tickCounter;
    private volatile boolean scanning;

    public WorldScanner(ScanData scanData) {
        this.scanData = scanData;
        this.currentChunkX = new AtomicInteger(-TOTAL_SCAN_RADIUS_CHUNKS);
        this.currentChunkZ = new AtomicInteger(-TOTAL_SCAN_RADIUS_CHUNKS);
        this.lastScanStartTime = new AtomicLong(System.currentTimeMillis());
        this.scanCycleCount = new AtomicInteger(0);
        this.tickCounter = new AtomicInteger(0);
        this.scanning = true;
    }

    public void tickScan(ServerLevel level) {
        if (!scanning || level == null) return;

        int tick = tickCounter.incrementAndGet();
        if (tick < TICK_INTERVAL) return;
        tickCounter.set(0);

        for (int i = 0; i < SCAN_CHUNKS_PER_BATCH; i++) {
            scanNextChunk(level);
        }
    }

    private void scanNextChunk(ServerLevel level) {
        int cx = currentChunkX.get();
        int cz = currentChunkZ.get();

        scanChunk(level, cx, cz);

        int nextX = cx + 1;
        int nextZ = cz;

        if (nextX > TOTAL_SCAN_RADIUS_CHUNKS) {
            nextX = -TOTAL_SCAN_RADIUS_CHUNKS;
            nextZ = cz + 1;
            if (nextZ > TOTAL_SCAN_RADIUS_CHUNKS) {
                nextZ = -TOTAL_SCAN_RADIUS_CHUNKS;
                scanCycleCount.incrementAndGet();
                long now = System.currentTimeMillis();
                long elapsed = now - lastScanStartTime.getAndSet(now);
                PathTracingScan.LOGGER.info("[Scanner] 第 {} 轮扫描完成，用时 {} ms (仅扫已加载区块)",
                    scanCycleCount.get(), elapsed);
            }
        }

        currentChunkX.set(nextX);
        currentChunkZ.set(nextZ);
    }

    private void scanChunk(ServerLevel level, int chunkX, int chunkZ) {
        try {
            net.minecraft.world.level.chunk.ChunkAccess maybeChunk =
                level.getChunkSource().getChunkNow(chunkX, chunkZ);
            if (!(maybeChunk instanceof LevelChunk chunk)) {
                return;
            }

            int worldStartX = chunkX * CHUNK_SIZE;
            int worldStartZ = chunkZ * CHUNK_SIZE;
            int minY = ScanData.getMinY();
            int maxY = ScanData.getMaxY();

            BlockPos.MutableBlockPos mutablePos = new BlockPos.MutableBlockPos();

            for (int dx = 0; dx < CHUNK_SIZE; dx++) {
                for (int dz = 0; dz < CHUNK_SIZE; dz++) {
                    int worldX = worldStartX + dx;
                    int worldZ = worldStartZ + dz;

                    int sectionMaxY = maxY;

                    for (int y = sectionMaxY; y >= minY; y--) {
                        int sectionY = y >> 4;
                        if (chunk.getSectionIndexFromSectionY(sectionY) < 0) {
                            y = (sectionY << 4) - 1;
                            continue;
                        }

                        mutablePos.set(worldX, y, worldZ);
                        BlockState state = chunk.getBlockState(mutablePos);

                        if (BlockColorResolver.isTargetBlock(state)) {
                            int color = BlockColorResolver.getColor(state);
                            scanData.setBlockColor(worldX, y, worldZ, color);
                        } else {
                            scanData.setBlockColor(worldX, y, worldZ, 0);
                        }
                    }
                }
            }
        } catch (Exception e) {
            PathTracingScan.LOGGER.warn("[Scanner] 扫描区块 ({},{}) 时出错: {}",
                chunkX, chunkZ, e.getMessage());
        }
    }

    public int getCurrentChunkX() {
        return currentChunkX.get();
    }

    public int getCurrentChunkZ() {
        return currentChunkZ.get();
    }

    public int getScanCycleCount() {
        return scanCycleCount.get();
    }

    public float getScanProgress() {
        long totalChunks = (long) (TOTAL_SCAN_RADIUS_CHUNKS * 2 + 1);
        totalChunks = totalChunks * totalChunks;
        int cx = currentChunkX.get() + TOTAL_SCAN_RADIUS_CHUNKS;
        int cz = currentChunkZ.get() + TOTAL_SCAN_RADIUS_CHUNKS;
        long done = (long) cz * (TOTAL_SCAN_RADIUS_CHUNKS * 2 + 1) + cx;
        return (float) done / (float) totalChunks;
    }

    public void resetScan() {
        currentChunkX.set(-TOTAL_SCAN_RADIUS_CHUNKS);
        currentChunkZ.set(-TOTAL_SCAN_RADIUS_CHUNKS);
        lastScanStartTime.set(System.currentTimeMillis());
        scanData.clearAll();
        tickCounter.set(0);
        PathTracingScan.LOGGER.info("[Scanner] 扫描进度已重置");
    }

    public void setScanning(boolean scanning) {
        this.scanning = scanning;
    }

    public boolean isScanning() {
        return scanning;
    }
}
