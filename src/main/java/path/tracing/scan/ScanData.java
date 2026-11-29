package path.tracing.scan;

import java.util.concurrent.ConcurrentHashMap;

public class ScanData {

    private static final int SCAN_RADIUS = 5000;
    private static final int SCAN_SIZE = SCAN_RADIUS * 2;
    private static final int MIN_Y = -64;
    private static final int MAX_Y = 320;
    public static final int TOTAL_LAYERS = MAX_Y - MIN_Y + 1;

    private final ConcurrentHashMap<Integer, ConcurrentHashMap<Long, Integer>> layerData;

    /**
     * 预先装箱的 y 键。Integer 只缓存 -128..127，而扫描要逐层走过 y=320..-64，
     * 直接用 int 作键会让扫描热路径每 tick 产生约 1500 个一次性 Integer。
     */
    private static final Integer[] Y_KEYS = new Integer[TOTAL_LAYERS];

    static {
        for (int index = 0; index < TOTAL_LAYERS; index++) {
            Y_KEYS[index] = MIN_Y + index;
        }
    }

    /** 调用方必须已确认 y 落在 [MIN_Y, MAX_Y] 内。 */
    private static Integer yKey(int y) {
        return Y_KEYS[y - MIN_Y];
    }

    public ScanData() {
        this.layerData = new ConcurrentHashMap<>(384, 0.75f, 2);
    }

    public static int getMinY() {
        return MIN_Y;
    }

    public static int getMaxY() {
        return MAX_Y;
    }

    public static int getScanRadius() {
        return SCAN_RADIUS;
    }

    public static int getScanSize() {
        return SCAN_SIZE;
    }

    public static long posToKey(int x, int z) {
        long xz = (x + SCAN_RADIUS);
        long zz = (z + SCAN_RADIUS);
        return (xz << 32) | (zz & 0xFFFFFFFFL);
    }

    public static int keyToX(long key) {
        return (int) (key >> 32) - SCAN_RADIUS;
    }

    public static int keyToZ(long key) {
        return (int) key - SCAN_RADIUS;
    }

    public void setBlockColor(int x, int y, int z, int color) {
        if (y < MIN_Y || y > MAX_Y) return;
        if (Math.abs(x) > SCAN_RADIUS || Math.abs(z) > SCAN_RADIUS) return;
        long key = posToKey(x, z);
        Integer layerKey = yKey(y);
        if (color == 0) {
            // 空层里没有任何东西可移除，直接跳过这次哈希探测。
            ConcurrentHashMap<Long, Integer> layer = layerData.get(layerKey);
            if (layer != null && !layer.isEmpty()) layer.remove(key);
        } else {
            ConcurrentHashMap<Long, Integer> layer = layerData.computeIfAbsent(layerKey, k -> new ConcurrentHashMap<>());
            layer.put(key, color);
        }
    }

    public int getBlockColor(int x, int y, int z) {
        if (y < MIN_Y || y > MAX_Y) return 0;
        if (Math.abs(x) > SCAN_RADIUS || Math.abs(z) > SCAN_RADIUS) return 0;
        ConcurrentHashMap<Long, Integer> layer = layerData.get(yKey(y));
        if (layer == null) return 0;
        return layer.getOrDefault(posToKey(x, z), 0);
    }

    public ConcurrentHashMap<Long, Integer> getLayerData(int y) {
        // yKey 是按 y-MIN_Y 查表，必须先确认 y 在合法范围内（越界当作空图层）
        if (y < MIN_Y || y > MAX_Y) return new ConcurrentHashMap<>();
        return layerData.getOrDefault(yKey(y), new ConcurrentHashMap<>());
    }

    public void clearLayer(int y) {
        if (y < MIN_Y || y > MAX_Y) return;
        ConcurrentHashMap<Long, Integer> layer = layerData.get(yKey(y));
        if (layer != null) {
            layer.clear();
        }
    }

    public void clearAll() {
        for (ConcurrentHashMap<Long, Integer> layer : layerData.values()) {
            layer.clear();
        }
        layerData.clear();
    }

    public int getBlockCount(int y) {
        if (y < MIN_Y || y > MAX_Y) return 0;
        ConcurrentHashMap<Long, Integer> layer = layerData.get(yKey(y));
        return layer != null ? layer.size() : 0;
    }
}
