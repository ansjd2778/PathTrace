package path.tracing.topology;

/**
 * 一次拓扑扫描的不可变结果快照。
 *
 * <p>线程安全约定：本对象构造完成后所有字段只读，因此 HTTP 线程可以直接读取，
 * 不需要加锁；扫描线程（服务端主线程）只需要在建图完成后整体替换 Map 中的引用。</p>
 *
 * <p>顶点与边用原始 int 数组存放，避免为每个方块创建对象对象头，
 * 50 万坐标上限下内存占用可控，也便于直接序列化成 JSON。</p>
 */
public final class TopologyResult {

    /** 扫描任务 id（网页用它查询 /api/topology?scanId=xxx）。 */
    public final String scanId;
    /** 维度 id，例如 minecraft:overworld。 */
    public final String dimension;
    /** 区域 AABB 的两个角（已归一化成 min/max）。 */
    public final int minX, minY, minZ, maxX, maxY, maxZ;
    /** 目标方块 id，例如 minecraft:diamond_ore 或某个模组方块。 */
    public final String blockId;
    /** 状态：running / done / failed。 */
    public final String status;
    /** 附加信息（失败原因、空结果说明等），正常完成时为空串。 */
    public final String message;
    /** 开始与完成时间（毫秒时间戳，0 表示尚未完成）。 */
    public final long startedAt, finishedAt;

    /** 顶点：世界坐标（与 vertices 数组下标一一对应）。 */
    public final int[] vx, vy, vz;
    /** 每个顶点所属连通分量 id（从 0 开始）。 */
    public final int[] vComponent;
    /** 边：两端顶点下标，长度相同的两个数组；保证 edgeA[i] < edgeB[i] 且无重复。 */
    public final int[] edgeA, edgeB;
    /** 连通分量个数。 */
    public final int componentCount;

    public TopologyResult(String scanId, String dimension,
                          int minX, int minY, int minZ, int maxX, int maxY, int maxZ,
                          String blockId, String status, String message,
                          long startedAt, long finishedAt,
                          int[] vx, int[] vy, int[] vz, int[] vComponent,
                          int[] edgeA, int[] edgeB, int componentCount) {
        this.scanId = scanId;
        this.dimension = dimension;
        this.minX = minX;
        this.minY = minY;
        this.minZ = minZ;
        this.maxX = maxX;
        this.maxY = maxY;
        this.maxZ = maxZ;
        this.blockId = blockId;
        this.status = status;
        this.message = message == null ? "" : message;
        this.startedAt = startedAt;
        this.finishedAt = finishedAt;
        this.vx = vx;
        this.vy = vy;
        this.vz = vz;
        this.vComponent = vComponent;
        this.edgeA = edgeA;
        this.edgeB = edgeB;
        this.componentCount = componentCount;
    }

    /** 运行中状态的占位结果（顶点/边为空）。 */
    public static TopologyResult running(String scanId, String dimension,
                                         int minX, int minY, int minZ,
                                         int maxX, int maxY, int maxZ,
                                         String blockId, long startedAt) {
        return new TopologyResult(scanId, dimension, minX, minY, minZ, maxX, maxY, maxZ,
            blockId, "running", "", startedAt, 0L,
            new int[0], new int[0], new int[0], new int[0],
            new int[0], new int[0], 0);
    }

    /** 失败状态（例如方块 id 不存在、世界未加载等）。 */
    public static TopologyResult failed(String scanId, String dimension,
                                        int minX, int minY, int minZ,
                                        int maxX, int maxY, int maxZ,
                                        String blockId, String message, long startedAt) {
        return new TopologyResult(scanId, dimension, minX, minY, minZ, maxX, maxY, maxZ,
            blockId, "failed", message, startedAt, System.currentTimeMillis(),
            new int[0], new int[0], new int[0], new int[0],
            new int[0], new int[0], 0);
    }

    public int vertexCount() {
        return vx.length;
    }

    public int edgeCount() {
        return edgeA.length;
    }

    /** 区域体积（方块数），用于命令阶段的 50 万上限校验。 */
    public static long volume(int x1, int y1, int z1, int x2, int y2, int z2) {
        return (Math.abs((long) x2 - x1) + 1L)
            * (Math.abs((long) y2 - y1) + 1L)
            * (Math.abs((long) z2 - z1) + 1L);
    }
}
