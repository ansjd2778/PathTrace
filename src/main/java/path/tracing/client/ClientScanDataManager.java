package path.tracing.client;

import net.fabricmc.api.EnvType;
import net.fabricmc.api.Environment;
import net.fabricmc.fabric.api.client.networking.v1.ClientPlayNetworking;
import net.fabricmc.fabric.api.networking.v1.PacketByteBufs;
import net.minecraft.client.Minecraft;
import net.minecraft.network.FriendlyByteBuf;
import path.tracing.scan.PathTracingScan;
import path.tracing.scan.ScanData;

import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

@Environment(EnvType.CLIENT)
public class ClientScanDataManager {

    private static final ConcurrentHashMap<Integer, ConcurrentHashMap<Long, Integer>> clientLayerData = new ConcurrentHashMap<>();
    /** 图层缺失时的占位空表：渲染路径每帧读取，不能每帧新建；任何调用方都不得写入它。 */
    private static final ConcurrentHashMap<Long, Integer> EMPTY_LAYER = new ConcurrentHashMap<>();
    private static final AtomicInteger currentDisplayLayer = new AtomicInteger(100);
    private static final AtomicInteger lastRequestedLayer = new AtomicInteger(-1);

    private static volatile float scanProgress = 0.0f;
    private static volatile int scanCycleCount = 0;
    private static volatile int currentChunkX = 0;
    private static volatile int currentChunkZ = 0;

    private static long lastRequestTime = 0;
    private static final long REQUEST_COOLDOWN_MS = 500;
    private static final long REQUEST_RETRY_MS = 10000;
    private static final AtomicInteger requestSequence = new AtomicInteger(0);
    private static final AtomicInteger activeRequest = new AtomicInteger(0);
    private static final AtomicInteger completedRequest = new AtomicInteger(0);
    private static volatile int lastCenterX = Integer.MIN_VALUE;
    private static volatile int lastCenterZ = Integer.MIN_VALUE;

    public static void init() {
        ClientPlayNetworking.registerGlobalReceiver(PathTracingScan.PACKET_SET_LAYER,
            (client, handler, buf, responseSender) -> {
                int y = buf.readInt();
                client.execute(() -> setCurrentLayer(y));
            });

        ClientPlayNetworking.registerGlobalReceiver(PathTracingScan.PACKET_LAYER_DATA,
            (client, handler, buf, responseSender) -> {
                int y = buf.readInt();
                int requestId = buf.readInt();
                boolean reset = buf.readBoolean();
                boolean complete = buf.readBoolean();
                int count = buf.readInt();
                if (requestId != activeRequest.get()) return;
                ConcurrentHashMap<Long, Integer> layer = clientLayerData.computeIfAbsent(y, ignored -> new ConcurrentHashMap<>());
                if (reset) layer.clear();
                for (int i = 0; i < count; i++) {
                    int worldX = buf.readInt();
                    int worldZ = buf.readInt();
                    int color = buf.readInt();
                    long key = ScanData.posToKey(worldX, worldZ);
                    layer.put(key, color);
                }
                if (complete) {
                    clientLayerData.put(y, layer);
                    completedRequest.set(requestId);
                }
            });

        ClientPlayNetworking.registerGlobalReceiver(PathTracingScan.PACKET_SCAN_STATUS,
            (client, handler, buf, responseSender) -> {
                scanProgress = buf.readFloat();
                scanCycleCount = buf.readInt();
                currentChunkX = buf.readInt();
                currentChunkZ = buf.readInt();
            });
    }

    public static void requestLayerIfNeeded(int y) {
        int clampedY = Math.max(ScanData.getMinY(), Math.min(ScanData.getMaxY(), y));
        currentDisplayLayer.set(clampedY);

        long now = System.currentTimeMillis();
        if (now - lastRequestTime < REQUEST_COOLDOWN_MS) {
            return;
        }
        Minecraft client = Minecraft.getInstance();
        if (client.player == null) return;
        int centerX = client.player.getBlockX();
        int centerZ = client.player.getBlockZ();
        boolean sameArea = Math.abs(centerX - lastCenterX) < 64 && Math.abs(centerZ - lastCenterZ) < 64;
        if (lastRequestedLayer.get() == clampedY && sameArea) {
            if (completedRequest.get() == activeRequest.get() || now - lastRequestTime < REQUEST_RETRY_MS) return;
        }
        lastRequestedLayer.set(clampedY);
        lastRequestTime = now;
        lastCenterX = centerX;
        lastCenterZ = centerZ;
        int requestId = requestSequence.incrementAndGet();
        activeRequest.set(requestId);

        FriendlyByteBuf buf = PacketByteBufs.create();
        buf.writeInt(clampedY);
        buf.writeInt(requestId);
        buf.writeInt(centerX);
        buf.writeInt(centerZ);
        buf.writeInt(128);
        ClientPlayNetworking.send(PathTracingScan.PACKET_LAYER_REQUEST, buf);
    }

    public static int getCurrentLayer() {
        return currentDisplayLayer.get();
    }

    public static void setCurrentLayer(int y) {
        int clamped = Math.max(ScanData.getMinY(), Math.min(ScanData.getMaxY(), y));
        if (currentDisplayLayer.getAndSet(clamped) != clamped) {
            requestLayerIfNeeded(clamped);
        }
    }

    public static ConcurrentHashMap<Long, Integer> getCurrentLayerData() {
        ConcurrentHashMap<Long, Integer> layer = clientLayerData.get(currentDisplayLayer.get());
        return layer != null ? layer : EMPTY_LAYER;
    }

    public static int getBlockColorAt(int worldX, int worldZ) {
        return getBlockColorAt(worldX, currentDisplayLayer.get(), worldZ);
    }

    public static int getBlockColorAt(int worldX, int y, int worldZ) {
        ConcurrentHashMap<Long, Integer> layer = clientLayerData.get(y);
        if (layer == null) return 0;
        return layer.getOrDefault(ScanData.posToKey(worldX, worldZ), 0);
    }

    public static float getScanProgress() {
        return scanProgress;
    }

    public static int getScanCycleCount() {
        return scanCycleCount;
    }

    public static int getCurrentChunkX() {
        return currentChunkX;
    }

    public static int getCurrentChunkZ() {
        return currentChunkZ;
    }
}
