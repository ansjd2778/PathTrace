package path.tracing.topology;

import net.minecraft.core.BlockPos;
import net.minecraft.core.Registry;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.level.Level;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.chunk.ChunkAccess;
import net.minecraft.world.level.chunk.ChunkStatus;
import net.minecraft.world.level.chunk.LevelChunk;
import net.minecraft.world.level.chunk.LevelChunkSection;
import path.tracing.PathTracing;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;

/**
 * 三维拓扑扫描管理器：按区块增量 + section 剪枝 + 时间预算。
 * 区块扫完即标 green；全部 green 后才建图并发布 done；中途区块卸载则硬失败。
 */
public final class TopologyScanManager {

    public static final int MAX_X = 512;
    public static final int MAX_Y = 256;
    public static final int MAX_Z = 512;
    public static final long MAX_VOLUME = 500_000L;
    public static final int COORDS_PER_TICK = 500;

    private static final long BUDGET_NS = 8_000_000L;
    private static final long BUDGET_NS_SLOW = 25_000_000L;
    private static final long VISITED_LIMIT = 5_000_000L;
    /**
     * 顶点数上限：建图阶段的内存峰值与顶点数成正比（哈希表 + 邻接表），
     * 30 万顶点约 60MB，是客户端安全的水平；超过它必然有 OOM 风险，直接失败。
     */
    private static final int MAX_VERTICES = 300_000;
    private static final long SLOW_AFTER_MS = 5_000L;

    public static final int CHUNK_OUTSIDE = 0;
    public static final int CHUNK_WAITING = 1;
    public static final int CHUNK_GREEN = 2;
    /** 范围内但区块未加载：需要玩家靠近才能继续。 */
    public static final int CHUNK_UNLOADED = 3;

    public static final Map<String, TopologyResult> RESULTS = new ConcurrentHashMap<>();
    private static final Map<String, Task> TASKS = new ConcurrentHashMap<>();
    /** 因区块未加载而等待的任务：不产出拓扑，只刷新网格状态，全绿后自动重建一次。 */
    private static final Map<String, Task> PENDING = new ConcurrentHashMap<>();
    /** 网格快照缓存：避免每帧 clone 数组（GUI 每帧调用会触发 GC 抖动）。 */
    private static volatile ChunkGrid cachedGrid = null;
    private static volatile String cachedGridId = null;
    private static volatile long cachedGridAt = 0L;
    private static final long GRID_CACHE_MS = 120L;
    private static volatile String noticeText = "";
    private static volatile long noticeAt = 0L;
    private static final long NOTICE_MS = 30_000L;

    /** 写入一条 HUD 提示（网格下方浮空显示）。 */
    public static void setNotice(String text) { noticeText = text == null ? "" : text; noticeAt = System.currentTimeMillis(); }

    /** 当前仍应显示的提示；超过 NOTICE_MS 返回空串。 */
    public static String currentNotice() {
        if (noticeText.isEmpty()) return "";
        return System.currentTimeMillis() - noticeAt > NOTICE_MS ? "" : noticeText;
    }

    private TopologyScanManager() {}

    public static final class ChunkGrid {
        public final int cols, rows;
        public final int minCX, minCZ;
        public final int[] states;
        public final int green, total, pending, unloaded;
        ChunkGrid(int cols, int rows, int minCX, int minCZ, int[] states,
                  int green, int total, int pending, int unloaded) {
            this.cols = cols; this.rows = rows;
            this.minCX = minCX; this.minCZ = minCZ;
            this.states = states;
            this.green = green; this.total = total;
            this.pending = pending; this.unloaded = unloaded;
        }
    }

    private static final class Task {
        final String scanId;
        final Level level;
        final String dimension;
        final int minX, minY, minZ, maxX, maxY, maxZ;
        final String blockId;
        final Set<Block> targets;
        final long startedAt;
        final int minCX, minCZ, cols, rows;
        final int[] chunkState;
        final boolean[] chunkStarted;
        int greenCount;
        final int chunkTotal;
        int chunkCursor = 0;
        int sectionCursor = 0;
        long visited = 0L;
        /** 被 maybeHas 剪枝跳过的 section 数（调试用）。 */
        int sectionsSkipped = 0;
        /** 实际遍历过的 section 数（调试用）。 */
        int sectionsScanned = 0;
        int skipGuard = 0;
        /** 因未加载被跳过的区块（按区块下标记录，用于统计去重）。 */
        final java.util.BitSet unloadedSeen = new java.util.BitSet();
        /** 因超时被中断的区块（下一轮会继续，不丢进度）。 */
        final java.util.BitSet timedOut = new java.util.BitSet();
        boolean slow = false;
        boolean retried = false;
        /** 命中方块的打包坐标（BlockPos.asLong），省掉逐格对象分配。 */
        long[] foundBuf = new long[1024];
        int foundCount = 0;

        Task(String scanId, Level level, String dimension,
             int minX, int minY, int minZ, int maxX, int maxY, int maxZ,
             String blockId, Set<Block> targets, long startedAt) {
            this.scanId = scanId;
            this.level = level;
            this.dimension = dimension;
            this.minX = minX; this.minY = minY; this.minZ = minZ;
            this.maxX = maxX; this.maxY = maxY; this.maxZ = maxZ;
            this.blockId = blockId;
            this.targets = targets;
            this.startedAt = startedAt;
            this.minCX = minX >> 4;
            this.minCZ = minZ >> 4;
            this.cols = (maxX >> 4) - minCX + 1;
            this.rows = (maxZ >> 4) - minCZ + 1;
            this.chunkTotal = cols * rows;
            this.chunkState = new int[chunkTotal];
            this.chunkStarted = new boolean[chunkTotal];
            for (int i = 0; i < chunkTotal; i++) chunkState[i] = CHUNK_WAITING;
        }
    }

    public static Set<Block> expandTargets(String patternList) {
        Set<Block> out = new LinkedHashSet<>();
        if (patternList == null) return out;
        for (String raw : patternList.split(",")) {
            String pat = raw.trim().toLowerCase(Locale.ROOT);
            if (pat.isEmpty()) continue;
            if (!pat.contains("*")) {
                ResourceLocation rl = ResourceLocation.tryParse(pat);
                if (rl != null && Registry.BLOCK.containsKey(rl)) out.add(Registry.BLOCK.get(rl));
                continue;
            }
            Pattern p = Pattern.compile(pat.replace(".", "\\.").replace("*", ".*"));
            for (ResourceLocation key : Registry.BLOCK.keySet()) {
                if (p.matcher(key.toString()).matches()) out.add(Registry.BLOCK.get(key));
            }
        }
        out.remove(Blocks.AIR);
        return out;
    }

    private static void fail(Task task, String reason, String message) {
        RESULTS.put(task.scanId, TopologyResult.failed(task.scanId, task.dimension,
            task.minX, task.minY, task.minZ, task.maxX, task.maxY, task.maxZ,
            task.blockId, "[" + reason + "] " + message, task.startedAt));
        TASKS.remove(task.scanId);
    }

    public static String submit(Level level, int x1, int y1, int z1, int x2, int y2, int z2,
                                String blockId) {
        int minX = Math.min(x1, x2), maxX = Math.max(x1, x2);
        int minY = Math.min(y1, y2), maxY = Math.max(y1, y2);
        int minZ = Math.min(z1, z2), maxZ = Math.max(z1, z2);
        String dimension = level.dimension().location().toString();
        String id = blockId == null || blockId.trim().isEmpty()
            ? TopologySettings.blockId()
            : blockId.trim();
        String scanId = "scan_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        long startedAt = System.currentTimeMillis();

        int sizeX = maxX - minX + 1, sizeY = maxY - minY + 1, sizeZ = maxZ - minZ + 1;
        if (sizeX > MAX_X || sizeY > MAX_Y || sizeZ > MAX_Z) {
            RESULTS.put(scanId, TopologyResult.failed(scanId, dimension,
                minX, minY, minZ, maxX, maxY, maxZ, id,
                "[DIMENSION_EXCEEDED] 选区 " + sizeX + "x" + sizeY + "x" + sizeZ
                    + " 超过上限 " + MAX_X + "x" + MAX_Y + "x" + MAX_Z, startedAt));
            return scanId;
        }

        Set<Block> targets = expandTargets(id);
        // 旧存档里可能存着已失效的 id：回退到默认识别方块并写回存档
        if (targets.isEmpty() && !TopologySettings.DEFAULT_BLOCK_ID.equals(id)) {
            Set<Block> fallback = expandTargets(TopologySettings.DEFAULT_BLOCK_ID);
            if (!fallback.isEmpty()) {
                targets = fallback;
                id = TopologySettings.DEFAULT_BLOCK_ID;
                TopologySettings.setBlockId(id);
            }
        }
        if (targets.isEmpty()) {
            RESULTS.put(scanId, TopologyResult.failed(scanId, dimension,
                minX, minY, minZ, maxX, maxY, maxZ, id,
                "[NO_MATCHING_BLOCK] 方块 id 没有匹配项：" + id, startedAt));
            return scanId;
        }

        Task task = new Task(scanId, level, dimension, minX, minY, minZ, maxX, maxY, maxZ,
            id, targets, startedAt);
        RESULTS.put(scanId, TopologyResult.running(scanId, dimension,
            minX, minY, minZ, maxX, maxY, maxZ, id, startedAt));
                TASKS.put(scanId, task);
        PathTracing.LOGGER.info("[Topology] 提交扫描 {} 区域=({}, {}, {})..({}, {}, {}) 方块={} 区块={}",
            scanId, minX, minY, minZ, maxX, maxY, maxZ, id, task.chunkTotal);
        // 有未加载区块不报错也不阻塞：扫描会跳过它们、边加载边绘制；
        // 全部区块都变绿之后才发布拓扑（保证结果完整）。
        int missing = countMissingChunks(task);
        if (missing > 0) {
            setNotice("还有 " + missing + " 个区块未加载：走近它们会自动补齐并继续绘制");
            PathTracing.LOGGER.info("[Topology] {} 有 {} 个区块未加载，将边加载边扫描", scanId, missing);
        }
        TopologyWand.chat("§b已提交扫描 " + scanId + "（区块 " + task.chunkTotal
            + (missing > 0 ? "，其中 " + missing + " 个未加载，走近会自动补齐" : "") + "）");
        return scanId;
    }


    /** 统计 AABB 覆盖区块中尚未加载的数量。 */
    private static int countMissingChunks(Task task) {
        int missing = 0;
        for (int i = 0; i < task.chunkTotal; i++) {
            int cx = task.minCX + (i % task.cols);
            int cz = task.minCZ + (i / task.cols);
            if (chunkAt(task.level, cx, cz) == null) missing++;
        }
        return missing;
    }

    /** 刷新等待中任务的区块状态：已加载的格子保持 WAITING（尚未扫描）。 */
    private static void refreshPendingStates(Task task) {
        for (int i = 0; i < task.chunkTotal; i++) {
            int cx = task.minCX + (i % task.cols);
            int cz = task.minCZ + (i / task.cols);
            if (chunkAt(task.level, cx, cz) == null) {
                task.chunkState[i] = CHUNK_WAITING;
            } else if (task.chunkState[i] == CHUNK_OUTSIDE) {
                task.chunkState[i] = CHUNK_WAITING;
            }
        }
    }

    /** 等待中的任务是否已全部加载（可自动重建）。 */
    private static boolean allChunksLoaded(Task task) {
        return countMissingChunks(task) == 0;
    }

    /** 推进所有等待中的任务：全绿则用相同参数自动重建一次。 */
    private static void advancePending() {
        if (PENDING.isEmpty()) return;
        for (Task task : new ArrayList<>(PENDING.values())) {
            if (task.retried) continue;
            refreshPendingStates(task);
            if (!allChunksLoaded(task)) continue;
            // 全部加载：同参数重建一次
            task.retried = true;
            PENDING.remove(task.scanId);
            String again = submit(task.level, task.minX, task.minY, task.minZ,
                task.maxX, task.maxY, task.maxZ, task.blockId);
            TopologyResult r = RESULTS.get(again);
            if (r != null && "failed".equals(r.status)) {
                setNotice(r.message);
            } else {
                setNotice("区块已补齐，正在重建拓扑…");
            }
            PathTracing.LOGGER.info("[Topology] 区块已补齐，自动重建 {}", again);
        }
    }    public static void tick() {
        if (TASKS.isEmpty()) return;
        for (Task task : new ArrayList<>(TASKS.values())) {
            advance(task);
        }
    }

    private static void advance(Task task) {
        long budget = (task.slow ? TopologySettings.slowBudgetMs() : TopologySettings.budgetMs()) * 1_000_000L;
        long deadline = System.nanoTime() + budget;
        while (System.nanoTime() < deadline) {
            if (task.greenCount >= task.chunkTotal) { finish(task); return; }
            if (!processOneSection(task)) return;
            if (task.skipGuard >= task.chunkTotal) { task.skipGuard = 0; return; }
        }
        // 本 tick 预算用尽：如果当前区块只扫了一半，记一次"超时跳过"（进度保留，下轮继续）
        if (task.chunkCursor < task.chunkTotal
            && task.chunkState[task.chunkCursor] != CHUNK_GREEN
            && task.sectionCursor > 0) {
            task.timedOut.set(task.chunkCursor);
        }
        if (!task.slow && System.currentTimeMillis() - task.startedAt > SLOW_AFTER_MS) {
            task.slow = true;
            PathTracing.LOGGER.info("[Topology] {} 耗时较长，提高单 tick 预算到 25ms", task.scanId);
        }
    }

    private static boolean processOneSection(Task task) {
        int chunkIndex = task.chunkCursor;
        int cx = task.minCX + (chunkIndex % task.cols);
        int cz = task.minCZ + (chunkIndex / task.cols);

        // 已完成的区块直接跳过（轮回复查时用）
        if (task.chunkState[chunkIndex] == CHUNK_GREEN) {
            task.chunkCursor++;
            task.sectionCursor = 0;
            if (task.chunkCursor >= task.chunkTotal) task.chunkCursor = 0;
            return true;
        }

        LevelChunk chunk = chunkAt(task.level, cx, cz);
        if (chunk == null) {
            // 未加载：不阻塞队列，跳到下一个区块；下一轮再回来查
            if (task.chunkStarted[chunkIndex]) {
                fail(task, "CHUNKS_UNLOADED_DURING_SCAN",
                    "扫描期间区块 (" + cx + "," + cz + ") 被卸载，结果不可信，请停留后重试");
                return false;
            }
            task.chunkCursor++;
            task.sectionCursor = 0;
            if (task.chunkCursor >= task.chunkTotal) task.chunkCursor = 0;
            return true;
        }
        task.chunkStarted[chunkIndex] = true;

        int secLow = task.minY >> 4;
        int secHigh = task.maxY >> 4;
        int secCount = secHigh - secLow + 1;

        if (task.sectionCursor >= secCount) {
            if (task.chunkState[chunkIndex] != CHUNK_GREEN) {
                task.chunkState[chunkIndex] = CHUNK_GREEN;
                task.greenCount++;
            }
            task.chunkCursor++;
            task.sectionCursor = 0;
            if (task.chunkCursor >= task.chunkTotal) task.chunkCursor = 0;
            return true;
        }

        int sectionIndex = secLow + task.sectionCursor;
        task.sectionCursor++;
        scanSection(task, chunk, cx, cz, sectionIndex);
        return true;
    }

    private static void scanSection(Task task, LevelChunk chunk, int cx, int cz, int sectionIndex) {
        int secBase = sectionIndex << 4;
        int y0 = Math.max(task.minY, secBase);
        int y1 = Math.min(task.maxY, secBase + 15);
        if (y0 > y1) return;

        try {
            LevelChunkSection[] sections = chunk.getSections();
            // getSections() 的数组下标从世界最低 section 起算；
            // 不能直接用绝对 section 下标（主世界 y=64 的数组下标是 8，不是 4），否则会检查错段导致漏扫。
            int arrayIndex = chunk.getSectionIndex(secBase);
            if (arrayIndex >= 0 && arrayIndex < sections.length) {
                LevelChunkSection sec = sections[arrayIndex];
                final Set<Block> targets = task.targets;
                if (sec == null || !sec.maybeHas(bs -> targets.contains(bs.getBlock()))) {
                    task.sectionsSkipped++;
                    return;   // 确定不含目标方块：整段跳过
                }
            }
        } catch (Throwable ignored) {
            // 剪枝异常不影响正确性，退化为逐格扫描
        }

        task.sectionsScanned++;
        int x0 = Math.max(task.minX, cx << 4);
        int x1 = Math.min(task.maxX, (cx << 4) + 15);
        int z0 = Math.max(task.minZ, cz << 4);
        int z1 = Math.min(task.maxZ, (cz << 4) + 15);
        BlockPos.MutableBlockPos cursor = new BlockPos.MutableBlockPos();
        for (int y = y0; y <= y1; y++) {
            for (int x = x0; x <= x1; x++) {
                for (int z = z0; z <= z1; z++) {
                    task.visited++;
                    if (task.visited > VISITED_LIMIT) {
                        fail(task, "VISITED_LIMIT_EXCEEDED",
                            "实际遍历超过 " + VISITED_LIMIT + " 格，请缩小选区");
                        return;
                    }
                    cursor.set(x, y, z);
                    try {
                        BlockState state = chunk.getBlockState(cursor);
                        if (task.targets.contains(state.getBlock())) {
                            if (task.foundCount == task.foundBuf.length) {
                                task.foundBuf = java.util.Arrays.copyOf(task.foundBuf,
                                    task.foundBuf.length + (task.foundBuf.length >> 1));
                            }
                            task.foundBuf[task.foundCount++] = BlockPos.asLong(x, y, z);
                            if (task.foundCount > MAX_VERTICES) {
                                fail(task, "TOO_MANY_VERTICES",
                                    "识别到超过 " + MAX_VERTICES + " 个方块，请缩小选区或收窄方块 id（当前 " + task.targets.size() + " 种）");
                                return;
                            }
                        }
                    } catch (Throwable t) {
                        PathTracing.LOGGER.warn("[Topology] 读取方块失败 {}", cursor, t);
                    }
                }
            }
        }
    }

    private static void finish(Task task) {
        try {
            TopologyResult result = TopologyBuilder.build(task.scanId, task.dimension,
                task.minX, task.minY, task.minZ, task.maxX, task.maxY, task.maxZ,
                task.blockId, task.foundBuf, task.foundCount, task.startedAt);
            RESULTS.put(task.scanId, result);
            PathTracing.LOGGER.info("[Topology] 扫描 {} 完成：顶点 {} 边 {} 连通块 {}",
                task.scanId, result.vertexCount(), result.edgeCount(), result.componentCount);
        } catch (Throwable t) {
            RESULTS.put(task.scanId, TopologyResult.failed(task.scanId, task.dimension,
                task.minX, task.minY, task.minZ, task.maxX, task.maxY, task.maxZ,
                task.blockId, "[BUILD_FAILED] 建图失败：" + t.getClass().getSimpleName(), task.startedAt));
            PathTracing.LOGGER.warn("[Topology] 建图失败", t);
        }
        TASKS.remove(task.scanId);
    }

    private static LevelChunk chunkAt(Level level, int cx, int cz) {
        try {
            if (!level.getChunkSource().hasChunk(cx, cz)) return null;
            ChunkAccess access = level.getChunk(cx, cz, ChunkStatus.FULL, false);
            return access instanceof LevelChunk ? (LevelChunk) access : null;
        } catch (Throwable t) {
            return null;
        }
    }

    /** 当前正在扫描的 id（含等区块的情况）；没有则返回 null。 */
    public static String activeScanId() {
        for (String id : TASKS.keySet()) return id;
        return pendingScanId();
    }

    /** 当前处于"等待区块加载"状态的扫描 id；没有则返回 null。 */
    public static String pendingScanId() {
        for (String id : PENDING.keySet()) return id;
        return null;
    }

    public static ChunkGrid chunkGrid(String scanId) {
        if (scanId == null) return null;
        long now = System.currentTimeMillis();
        ChunkGrid c = cachedGrid;
        if (c != null && scanId.equals(cachedGridId) && now - cachedGridAt < GRID_CACHE_MS) {
            return c;
        }
        Task task = TASKS.get(scanId);
        if (task == null) task = PENDING.get(scanId);
        if (task == null) return null;
        int pending = 0, unloaded = 0;
        for (int s : task.chunkState) {
            if (s == CHUNK_WAITING) pending++;
            else if (s == CHUNK_UNLOADED) unloaded++;
        }
        ChunkGrid built = new ChunkGrid(task.cols, task.rows, task.minCX, task.minCZ,
            task.chunkState.clone(), task.greenCount, task.chunkTotal, pending, unloaded);
        cachedGrid = built;
        cachedGridId = scanId;
        cachedGridAt = now;
        return built;
    }

    /** 网格下方的进度/原因文本，例如 "未加载 12 · 超时 3"。 */
    public static String progressText(String scanId) {
        Task task = TASKS.get(scanId);
        if (task == null) task = PENDING.get(scanId);
        if (task == null) return "";
        int unloaded = task.unloadedSeen.cardinality();
        int timedOut = task.timedOut.cardinality();
        StringBuilder sb = new StringBuilder();
        if (unloaded > 0) sb.append("未加载 ").append(unloaded);
        if (timedOut > 0) { if (sb.length() > 0) sb.append(" · "); sb.append("超时跳过 ").append(timedOut); }
        return sb.toString();
    }

    /** 调试计数：扫描过程到底做了什么（排查"扫不到方块"用）。 */
    public static String debugInfo(String scanId) {
        Task task = TASKS.get(scanId);
        if (task == null) task = PENDING.get(scanId);
        if (task == null) return null;
        return "区块 " + task.greenCount + "/" + task.chunkTotal
            + " · 已扫 section " + task.sectionsScanned
            + " · 剪枝跳过 " + task.sectionsSkipped
            + " · 遍历格数 " + task.visited
            + " · 命中 " + task.foundCount
            + " · 方块模式 " + task.blockId
            + " · 匹配方块种数 " + task.targets.size()
            + " · 区域 Y " + task.minY + ".." + task.maxY
            + " · 预算 " + TopologySettings.budgetMs() + "ms";
    }

    public static int[] chunkStatesOf(String scanId) {
        Task task = TASKS.get(scanId);
        return task == null ? null : task.chunkState.clone();
    }

    public static List<TopologyResult> listResults() {
        return new ArrayList<>(RESULTS.values());
    }

    public static TopologyResult get(String scanId) {
        return scanId == null ? null : RESULTS.get(scanId);
    }

    public static void shutdown() {
        TASKS.clear();
        RESULTS.clear();
    }

    public static void initServerEvents(MinecraftServer serverIgnored) {
    }
}
