// 拓扑链路端到端测试：选区 → 扫描建图 → JSON 契约 → 前端解析 → 渲染数据
// 说明：本测试在没有游戏进程的环境下运行，因此"建图算法"部分是**对 TopologyBuilder 的等价重实现**，
// 用于验证算法语义（排序去重 / 6 邻域建边 / i<j 去重 / BFS 连通分量）；
// "契约"部分是对 Java 与 JS 源码的静态断言，确保两端字段名一致、查询参数不丢失。
const fs = require("fs");
const path = require("path");
const assert = require("assert");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const builder = read("src/main/java/path/tracing/topology/TopologyBuilder.java");
const manager = read("src/main/java/path/tracing/topology/TopologyScanManager.java");
const http = read("src/main/java/path/tracing/topology/TopologyHttp.java");
const wand = read("src/main/java/path/tracing/topology/TopologyWand.java");
const web = read("src/main/java/path/tracing/client/PathTracingWebServer.java");
const hud = read("src/main/java/path/tracing/client/ScanMapHudRenderer.java");
const js = read("src/main/resources/webroot/path-editor-topology.js");

let pass = 0;
const ok = (cond, msg) => {
  assert(cond, msg);
  pass++;
};

// ---------------- 1. 建图算法语义（等价重实现） ----------------
const DIRS = [
  [1, 0, 0], [-1, 0, 0],
  [0, 1, 0], [0, -1, 0],
  [0, 0, 1], [0, 0, -1],
];

function buildTopology(coords) {
  // 去重 + 排序
  const seen = new Set();
  const uniq = [];
  for (const [x, y, z] of coords) {
    const k = `${x},${y},${z}`;
    if (seen.has(k)) continue;
    seen.add(k);
    uniq.push([x, y, z]);
  }
  uniq.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);

  const index = new Map(uniq.map((c, i) => [c.join(","), i]));

  // 6 邻域建边，只记录 i < j
  const edges = [];
  for (let i = 0; i < uniq.length; i++) {
    const [x, y, z] = uniq[i];
    for (const [dx, dy, dz] of DIRS) {
      const j = index.get(`${x + dx},${y + dy},${z + dz}`);
      if (j !== undefined && j > i) edges.push([i, j]);
    }
  }

  // BFS 连通分量
  const adj = uniq.map(() => []);
  for (const [a, b] of edges) {
    adj[a].push(b);
    adj[b].push(a);
  }
  const comp = new Array(uniq.length).fill(-1);
  let components = 0;
  for (let s = 0; s < uniq.length; s++) {
    if (comp[s] !== -1) continue;
    const queue = [s];
    comp[s] = components;
    for (let head = 0; head < queue.length; head++) {
      const v = queue[head];
      for (const w of adj[v]) {
        if (comp[w] === -1) {
          comp[w] = components;
          queue.push(w);
        }
      }
    }
    components++;
  }

  return {
    vertices: uniq.map(([x, y, z], i) => ({ x, y, z, component: comp[i] })),
    edges,
    components,
  };
}

// 一条 5 格直线
{
  const r = buildTopology([[0, 64, 0], [1, 64, 0], [2, 64, 0], [3, 64, 0], [4, 64, 0]]);
  ok(r.vertices.length === 5, "5 格直线应产生 5 个顶点");
  ok(r.edges.length === 4, "5 格直线应有 4 条邻接边");
  ok(r.components === 1, "5 格直线应是 1 个连通分量");
}

// 直线 + 一个孤立方块
{
  const coords = [[0, 64, 0], [1, 64, 0], [2, 64, 0], [3, 64, 0], [4, 64, 0], [0, 70, 0]];
  const r = buildTopology(coords);
  ok(r.vertices.length === 6, "直线+孤立方块应有 6 个顶点");
  ok(r.edges.length === 4, "孤立方块不应产生边");
  ok(r.components === 2, "孤立方块应形成第 2 个连通分量");
}

// L 形拐角必须连通
{
  const r = buildTopology([[0, 64, 0], [1, 64, 0], [1, 64, 1]]);
  ok(r.edges.length === 2, "L 形应有 2 条边");
  ok(r.components === 1, "L 形拐角必须连通");
}

// 同一平面 2x2
{
  const r = buildTopology([[0, 64, 0], [1, 64, 0], [0, 64, 1], [1, 64, 1]]);
  ok(r.vertices.length === 4, "2x2 应有 4 个顶点");
  ok(r.edges.length === 4, "2x2 在同一平面应有 4 条边");
  ok(r.components === 1, "2x2 应连通");
}

// 仅对角相邻（6 邻域不算连通）
{
  const r = buildTopology([[0, 64, 0], [1, 64, 1]]);
  ok(r.edges.length === 0, "对角相邻在 6 邻域下不应连边");
  ok(r.components === 2, "对角相邻应是 2 个连通分量");
}

// 重复坐标必须去重
{
  const r = buildTopology([[0, 64, 0], [0, 64, 0], [1, 64, 0]]);
  ok(r.vertices.length === 2, "重复坐标必须去重");
  ok(r.edges.length === 1, "去重后应只有 1 条边");
}

// ---------------- 2. 建图实现必须是打包坐标 + 二分 + CSR ----------------
ok(builder.includes("Arrays.sort(keys)"), "建图必须对打包坐标排序（替代哈希表）");
ok(builder.includes("Arrays.binarySearch(keys"), "邻域查找必须用二分查找");
ok(builder.includes("BlockPos.getX(k)") && builder.includes("BlockPos.getY(k)"), "顶点坐标必须从打包 long 解出");
const builderCode = builder.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
ok(!builderCode.includes("List<List<Integer>>"), "邻接表不得再用 List<List<Integer>>（必须 CSR）");
ok(builder.includes("int[] adj = new int[off[m]]"), "必须使用 CSR 邻接数组");
ok(builder.includes("queue[tail++]"), "连通分量必须用 BFS 队列");
ok(builder.includes('"done"'), "建图成功必须返回 done 状态");

// ---------------- 3. 扫描器：顶点上限与打包缓冲 ----------------
ok(manager.includes("long[] foundBuf"), "扫描器必须用打包 long 缓冲保存顶点");
ok(manager.includes("foundCount"), "扫描器必须有顶点计数");
ok(manager.includes("MAX_VERTICES = 300_000"), "必须有 30 万顶点熔断（防 OOM）");
ok(manager.includes("TOO_MANY_VERTICES"), "顶点超限必须有明确原因码");
ok(manager.includes("CHUNKS_UNLOADED_DURING_SCAN"), "扫描中区块被卸载必须报错");
ok(manager.includes("skipGuard"), "整片未加载时必须让出 tick 而不是空转");
ok(manager.includes("greenCount >= task.chunkTotal"), "必须全部区块变绿才发布拓扑");

// ---------------- 4. HTTP 契约 ----------------
ok(http.includes('out.addProperty("scanId"'), "响应必须含 scanId");
ok(http.includes('out.addProperty("status"'), "响应必须含 status");
ok(http.includes('out.addProperty("vertexCount"'), "响应必须含 vertexCount");
ok(http.includes('out.addProperty("edgeCount"'), "响应必须含 edgeCount");
ok(http.includes('out.add("vertices", vertices)'), "响应必须含 vertices 数组");
ok(http.includes('v.addProperty("x", r.vx[i])'), "顶点必须带 x");
ok(http.includes('v.addProperty("component", r.vComponent[i])'), "顶点必须带 component");
ok(http.includes('o.addProperty("scanId", result)'), "/toposcan 必须返回 scanId");
ok(http.includes('case "/topology"'), "必须有 /topology 端点");
ok(http.includes('case "/topology/chunkgrid"'), "必须有 /topology/chunkgrid 端点");

// ---------------- 5. 查询参数链路（404 回归） ----------------
ok(web.includes("getRawQuery()"), "路由必须读取原始查询串");
ok(web.includes("subWithQuery"), "路由必须把查询串拼回 sub");
ok(web.includes("tryHandle(subWithQuery"), "必须把带查询串的路径传给拓扑处理器");
ok(!web.includes("tryHandle(sub, ex, srv)"), "不得再把不含查询串的 sub 直接传进去");

// ---------------- 6. 前端解析与渲染 ----------------
ok(js.includes("const scanId = r.json && r.json.scanId"), "前端必须从 /toposcan 响应取 scanId");
ok(js.includes('api("/api/scans")'), "前端必须轮询 /api/scans");
ok(js.includes("cur.status === \"running\""), "前端必须识别 running");
ok(js.includes("cur.status === \"failed\""), "前端必须识别 failed");
ok(js.includes("data.vertices || []"), "前端必须读取 vertices");
ok(js.includes("v.x") && js.includes("v.y") && js.includes("v.z"), "前端必须用顶点 x/y/z 渲染");
ok(js.includes("data.edgeCount"), "前端必须显示 edgeCount");
ok(js.includes("new THREE.InstancedMesh"), "渲染必须用 InstancedMesh 批量绘制立方体");
ok(js.includes("bindOrbitDrag"), "必须支持左键拖拽旋转");

// ---------------- 7. HUD 与选区链路 ----------------
ok(wand.includes("world.isClientSide"), "权杖必须区分客户端/服务端");
ok(wand.includes("DEBOUNCE_MS"), "权杖必须有去重（一次点击触发两次回调）");
ok(wand.includes("TopologyClientData.setSelection"), "创建选区必须写入客户端数据");
ok(wand.includes("clearSelection"), "必须支持删除选区");
ok(hud.includes("activeScanId()"), "HUD 必须在扫描期间切网格模式");
ok(hud.includes("progressText("), "HUD 必须显示未加载/超时统计");

// ---------------- 8. JSON 往返（模拟 toJson → 前端解析） ----------------
{
  const shape = [];
  for (let x = 0; x < 10; x++) shape.push([x, 64, 0]);
  const r = buildTopology(shape);

  // 模拟 TopologyHttp.toJson 的输出
  const payload = {
    scanId: "scan_test000001",
    status: "done",
    vertexCount: r.vertices.length,
    edgeCount: r.edges.length,
    componentCount: r.components,
    vertices: r.vertices,
    edges: r.edges,
  };
  const wire = JSON.parse(JSON.stringify(payload));

  // 模拟前端 loadTopology 的解析
  const cubes = (wire.vertices || []).map((v) => ({ x: v.x, y: v.y, z: v.z }));
  ok(cubes.length === 10, "JSON 往返后立方体数必须等于顶点数");
  ok(wire.edgeCount === 9, "JSON 往返后边数必须保留");
  ok(cubes[0].x === 0 && cubes[9].x === 9, "立方体坐标必须按排序输出且完整");
  ok(wire.status === "done", "完成状态必须是 done");
}

console.log(`PASS topology-chain: ${pass} assertions`);
