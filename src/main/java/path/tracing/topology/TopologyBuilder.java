package path.tracing.topology;

import net.minecraft.core.BlockPos;

import java.util.Arrays;

/**
 * 由图元顶点构建拓扑结果（打包坐标 + 排序二分 + CSR 邻接）。
 *
 * <p>与旧实现的区别：</p>
 * <ul>
 *   <li>顶点以 {@code long} 打包存储，不再为每个方块创建 {@link BlockPos} 对象；</li>
 *   <li>邻域查找用「排序 + 二分」替代 {@code HashMap<Long,Integer>}，省掉哈希表的大块内存；</li>
 *   <li>邻接表用 CSR（两个 int 数组）替代 {@code List<List<Integer>>}，30 万顶点只需几 MB。</li>
 * </ul>
 *
 * <p>顶点下标 = 坐标排序后的位置，因此输出顺序按打包值（大致 y→z→x）排列，
 * 边与连通分量都基于同一套下标，语义与旧实现一致。</p>
 */
final class TopologyBuilder {

    private static final int[][] NEIGHBORS = {
        {1, 0, 0}, {-1, 0, 0}, {0, 1, 0}, {0, -1, 0}, {0, 0, 1}, {0, 0, -1}
    };

    private TopologyBuilder() {}

    static TopologyResult build(String scanId, String dimension,
                                int minX, int minY, int minZ, int maxX, int maxY, int maxZ,
                                String blockId, long[] packed, int count, long startedAt) {
        int n = Math.max(0, count);

        // ---- a) 排序 + 去重（坐标唯一，去重仅作防御）----
        long[] keys = Arrays.copyOf(packed, n);
        Arrays.sort(keys);
        int m = 0;
        for (int i = 0; i < n; i++) {
            if (m == 0 || keys[i] != keys[m - 1]) keys[m++] = keys[i];
        }

        // ---- b) 6 邻域建边（二分查找，只记录 i < j）----
        int cap = Math.max(16, m);
        int[] ea = new int[cap];
        int[] eb = new int[cap];
        int ec = 0;
        for (int i = 0; i < m; i++) {
            long k = keys[i];
            int x = BlockPos.getX(k), y = BlockPos.getY(k), z = BlockPos.getZ(k);
            for (int[] d : NEIGHBORS) {
                long nk = BlockPos.asLong(x + d[0], y + d[1], z + d[2]);
                int j = Arrays.binarySearch(keys, 0, m, nk);
                if (j > i) {
                    if (ec == ea.length) {
                        int len = ea.length + (ea.length >> 1) + 16;
                        ea = Arrays.copyOf(ea, len);
                        eb = Arrays.copyOf(eb, len);
                    }
                    ea[ec] = i;
                    eb[ec] = j;
                    ec++;
                }
            }
        }

        // ---- c) CSR 邻接表 ----
        int[] deg = new int[m + 1];
        for (int e = 0; e < ec; e++) {
            deg[ea[e]]++;
            deg[eb[e]]++;
        }
        int[] off = new int[m + 1];
        for (int i = 0; i < m; i++) off[i + 1] = off[i] + deg[i];
        int[] adj = new int[off[m]];
        int[] fill = Arrays.copyOf(off, m);
        for (int e = 0; e < ec; e++) {
            adj[fill[ea[e]]++] = eb[e];
            adj[fill[eb[e]]++] = ea[e];
        }

        // ---- d) BFS 连通分量 ----
        int[] component = new int[m];
        Arrays.fill(component, -1);
        int[] queue = new int[m];
        int componentCount = 0;
        for (int s = 0; s < m; s++) {
            if (component[s] != -1) continue;
            int head = 0, tail = 0;
            queue[tail++] = s;
            component[s] = componentCount;
            while (head < tail) {
                int v = queue[head++];
                for (int p = off[v]; p < off[v + 1]; p++) {
                    int w = adj[p];
                    if (component[w] == -1) {
                        component[w] = componentCount;
                        queue[tail++] = w;
                    }
                }
            }
            componentCount++;
        }

        // ---- e) 组装结果 ----
        int[] vx = new int[m];
        int[] vy = new int[m];
        int[] vz = new int[m];
        for (int i = 0; i < m; i++) {
            vx[i] = BlockPos.getX(keys[i]);
            vy[i] = BlockPos.getY(keys[i]);
            vz[i] = BlockPos.getZ(keys[i]);
        }
        int[] edgeA = Arrays.copyOf(ea, ec);
        int[] edgeB = Arrays.copyOf(eb, ec);

        return new TopologyResult(scanId, dimension,
            minX, minY, minZ, maxX, maxY, maxZ,
            blockId, "done", "", startedAt, System.currentTimeMillis(),
            vx, vy, vz, component, edgeA, edgeB, componentCount);
    }
}