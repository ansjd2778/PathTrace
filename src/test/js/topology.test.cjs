// 三维拓扑功能回归（源码断言，与项目其它测试同风格）
// 覆盖：拓扑建图算法、选区不破坏方块、SavedData 持久化、HTTP 端点与 CORS、编辑器 3D 界面接线
const fs = require("node:fs");
const assert = require("node:assert/strict");

const read = (p) => fs.readFileSync(p, "utf8");
const builder = read("src/main/java/path/tracing/topology/TopologyBuilder.java");
const result = read("src/main/java/path/tracing/topology/TopologyResult.java");
const manager = read("src/main/java/path/tracing/topology/TopologyScanManager.java");
const saved = read("src/main/java/path/tracing/topology/TopologySavedData.java");
const http = read("src/main/java/path/tracing/topology/TopologyHttp.java");
const command = read("src/main/java/path/tracing/topology/TopologyCommand.java");
const webServer = read("src/main/java/path/tracing/client/PathTracingWebServer.java");
const editorHtml = read("src/main/resources/webroot/path-editor.html");
const viewer = read("src/main/resources/webroot/path-editor-topology.js");

// ---- 1. 建图算法：坐标压缩 / 6 邻域去重 / BFS ----
assert(builder.includes("Arrays.sort(keys)") && builder.includes("Arrays.binarySearch(keys"), "坐标压缩必须用排序+二分（替代哈希表）");
assert(builder.includes("if (j > i)"), "6 邻域建边必须只记 i<j，避免重复边");
assert(builder.includes("int[] off = new int[m + 1]") && builder.includes("int[] adj = new int[off[m]]"),
  "BFS 必须用 CSR 无向邻接（两个 int 数组）");
assert(builder.includes("component[s] = componentCount;"), "BFS 必须给每个顶点标连通分量");
assert(builder.includes("int[] vx = new int[m]") && builder.includes("int[] edgeA = Arrays.copyOf(ea, ec)"),
  "结果必须打包成原始 int 数组，供 HTTP 线程只读");

// ---- 2. 结果数据类 ----
assert(result.includes("public final int[] vx, vy, vz;"), "顶点坐标必须用 int[] 紧凑存放");
assert(result.includes("public static TopologyResult running("), "必须有 running 占位状态");
assert(result.includes("public static TopologyResult failed("), "必须有 failed 状态");
assert(result.includes("public static long volume("), "必须有体积计算方法（50 万上限校验用）");

// ---- 3. 扫描管理：分批 / 跳过未加载 / 上限 / 线程安全 ----
assert(manager.includes("public static final int COORDS_PER_TICK = 500;"), "每 tick 必须只处理 500 个坐标");
assert(manager.includes("ChunkStatus.FULL, false"), "读取区块必须用 getChunk(cx, cz, ChunkStatus.FULL, false)，绝不强制加载");
assert(manager.includes("public static final long MAX_VOLUME = 500_000L;"), "必须有 50 万体积上限");
assert(manager.includes("new ConcurrentHashMap<>()"), "扫描结果必须放 ConcurrentHashMap，供 HTTP 线程只读");
assert(manager.includes("TopologyBuilder.build("), "扫描完成后必须在主线程调用建图");
assert(manager.includes("Registry.BLOCK.containsKey(rl)"), "方块 id 必须走 Registry 解析，不得硬编码");

// ---- 4. 持久化 ----
assert(saved.includes("extends SavedData"), "1.18.2 的持久化基类是 SavedData");
assert(saved.includes("setDirty()"), "写入后必须 setDirty() 触发保存");
assert(saved.includes('DEFAULT_BLOCK_ID = "mishanguc:road*"'), "默认识别方块应为迷上城建道路方块");
assert(saved.includes("synchronized"), "标记点读写必须同步，避免并发修改异常");

// ---- 5. HTTP 端点与 CORS ----
for (const route of ["/topology", "/scans", "/toposcan", "/toposelect", "/topoblocksetting", "/markers"]) {
  assert(http.includes(`case "${route}"`), `必须实现端点 ${route}`);
}
assert(http.includes('ex.getResponseHeaders().set("Access-Control-Allow-Origin", "*")'), "必须设置 CORS 允许来源");
assert(http.includes('ex.getResponseHeaders().set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")'),
  "必须声明允许的方法");
assert(http.includes("sendResponseHeaders(204, -1)"), "OPTIONS 预检必须返回 204");
assert(http.includes("server.execute("), "世界访问必须通过 server.execute 回到主线程");
assert(webServer.includes("TopologyHttp.tryHandle("), "8787 分发链必须接入拓扑端点");

// ---- 6. 选区工具：连续两次左键且不破坏方块 ----
assert(command.includes("AttackBlockCallback.EVENT.register"), "选区必须用 AttackBlockCallback");
assert(command.includes("return InteractionResult.FAIL;"), "选区模式下必须取消攻击，方块不被破坏");
assert(command.includes("return InteractionResult.PASS;"), "非选区模式必须放行，不影响正常挖掘");
assert(command.includes("SELECT_MODE.remove(id)"), "两次取角后必须自动退出选区模式");
assert(command.includes("SELECT_MODE.clear()"), "退出世界必须清空选区模式标志位");
assert(command.includes("setSelection("), "选满两角必须写入持久化（新选区覆盖旧选区）");

// ---- 7. 编辑器 3D 界面接线 ----
assert(editorHtml.includes('src="path-editor-topology.js"'), "编辑器必须引入三维拓扑界面脚本");
assert(viewer.includes("🧊 三维拓扑"), "右上角必须有三维拓扑按钮");
assert(viewer.includes("← 返回主界面"), "三维界面左上角必须有返回主界面按钮");
assert(viewer.includes("topologyOverlay"), "必须有覆盖层容器");
assert(viewer.includes("#ffffff"), "识别方块弹窗必须为白色背景（与拓扑深色背景区分）");
assert(viewer.includes("#22c55e"), "保存按钮必须是绿色");
assert(viewer.includes("/api/topoblocksetting"), "保存必须写回 /api/topoblocksetting");
assert(viewer.includes("/api/toposelect"), "必须读取游戏内最新选区");
assert(viewer.includes("/api/toposcan"), "必须能提交扫描");
assert(viewer.includes("/api/topology?scanId="), "必须按 scanId 拉取拓扑");
assert(viewer.includes("#bfe3ff") || viewer.includes("#8fc7f5"), "方块必须用浅蓝色渲染");

console.log("topology checks passed");
