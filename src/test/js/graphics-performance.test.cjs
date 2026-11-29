const fs = require("node:fs");
const assert = require("node:assert/strict");

const hud = fs.readFileSync("src/main/java/path/tracing/client/NavHudRenderer.java", "utf8");
const navRoute = fs.readFileSync("src/main/java/path/tracing/client/NavRouteData.java", "utf8");
const roads = fs.readFileSync("src/main/java/path/tracing/client/RoadDataLoader.java", "utf8");
const scanData = fs.readFileSync("src/main/java/path/tracing/scan/ScanData.java", "utf8");
const scanManager = fs.readFileSync("src/main/java/path/tracing/client/ClientScanDataManager.java", "utf8");
const pointHud = fs.readFileSync("src/main/java/path/tracing/client/ScanMapHudRenderer.java", "utf8");
const editor = fs.readFileSync("src/main/resources/webroot/path-editor.js", "utf8");
const page = fs.readFileSync("src/main/resources/webroot/map-navigation.html", "utf8");

function methodBody(source, signature) {
  const start = source.indexOf(signature);
  assert.notEqual(start, -1, `missing ${signature}`);
  const brace = source.indexOf("{", start);
  let depth = 0;
  for (let i = brace; i < source.length; i++) {
    if (source[i] === "{") depth++;
    if (source[i] === "}" && --depth === 0) return source.slice(brace, i + 1);
  }
  throw new Error(`unterminated ${signature}`);
}

// ---- 图形正确性：裁剪与坐标栈必须成对收尾 ----
// 原实现 enableScissor / pushPose 与收尾语句之间没有 try-finally，而绘制异常会被
// 上层 try/catch 记入日志，于是 scissor 会一直开着把整个 GUI 裁到地图矩形内。
assert(/finally\s*\{\s*RenderSystem\.disableScissor\(\);/.test(hud),
  "the map scissor must be disabled in a finally block so a draw failure cannot clip the whole GUI");
const mapBody = methodBody(hud, "private static void renderMap(");
assert.equal((mapBody.match(/ps\.pushPose\(\)/g) || []).length,
  (mapBody.match(/ps\.popPose\(\)/g) || []).length,
  "every pushPose in the map renderer must have a matching popPose");
assert(mapBody.includes("RenderSystem.enableScissor(") && mapBody.includes("RenderSystem.disableScissor()"),
  "the map scissor must still be enabled and disabled exactly once");

// 扫描 HUD 原先是裸注册回调，异常会逃进 Fabric 事件分发导致崩溃报告。
assert(pointHud.includes("catch (Exception e)") && pointHud.includes('PathTracing.LOGGER.error("[PointHud]'),
  "the point HUD must catch render failures like the navigation HUD does");
assert(pointHud.includes("PathTracing.LOGGER.error") && pointHud.includes("ERROR_LOG_INTERVAL_MS"),
  "point HUD render failures must be logged at a limited rate, not once per frame");

// 大 GUI 缩放下面板宽度可能算成 0 或负数，退化成空条纹并让文字宽度变负。
assert(hud.includes("Math.max(1, Math.min(240, logicalScreenWidth - panelX * 2))"),
  "the railway panel width must stay positive at large GUI scales");

// ---- 性能：drawRoads 不得每帧全量过滤 24 次 ----
const drawRoadsBody = methodBody(hud, "private static void drawRoads(");
assert(!drawRoadsBody.includes("new ArrayList<>(RoadDataLoader.loadRoadSegments())"),
  "the road list returned by the loader is already an unmodifiable cache and must not be copied per frame");
assert(drawRoadsBody.includes("roadBuckets") && drawRoadsBody.includes("oneWayRoads"),
  "roads must be bucketed in a single pass instead of filtered 24 times per frame");
assert.equal((drawRoadsBody.match(/for \(RoadDataLoader\.RoadSegment seg : RoadDataLoader\.loadRoadSegments\(\)\)/g) || []).length, 1,
  "the full road list must be walked exactly once per frame");

// ---- 性能：路线段 → 匹配道路 的结果必须被缓存 ----
// 原实现每个路线段每帧全量扫描一次道路，且投影与绘制各扫一次，复杂度 O(路线段 × 道路)。
const matchingBody = methodBody(hud, "private static RoadDataLoader.RoadSegment findMatchingRoadSegment(");
assert(!matchingBody.includes("roadMatchCache"),
  "the raw matcher must stay a pure scan; caching belongs in the wrapper");
assert(hud.includes("findMatchingRoadSegmentFor(") && hud.includes("roadMatchCache"),
  "matched roads must be cached per route segment");
assert(hud.includes("roadMatchCache.clear()")
  && hud.includes("NavRouteData.getRevision()") && hud.includes("RoadDataLoader.getRevision()"),
  "the match cache must be invalidated by both the route revision and the road revision");
assert(roads.includes("revision++") && roads.includes("public static long getRevision()"),
  "RoadDataLoader must expose a revision that changes on every refresh");
assert(navRoute.includes("public static long getRevision()") && navRoute.includes("revision++"),
  "NavRouteData must expose a revision that changes on setRoute and clear");

// ---- 性能：只读视图与累计距离 ----
assert(navRoute.includes("pointsView") && !navRoute.includes("Collections.unmodifiableList(new ArrayList<>(points))"),
  "getPoints must return a cached view instead of copying the whole list on every call");
assert(hud.includes("routePrefixDistances(") && hud.includes("routePrefixRevision"),
  "the travelled distance must reuse a per-revision prefix sum instead of re-summing from index 0 each frame");

// ---- 性能：扫描热路径不得装箱、不得每帧新建表 ----
assert(scanData.includes("Y_KEYS") && scanData.includes("private static Integer yKey(int y)"),
  "the scan hot path must reuse pre-boxed y keys instead of allocating an Integer per block");
assert(!scanData.includes("layerData.get(y)") && !scanData.includes("layerData.getOrDefault(y,"),
  "the scan layer map must be indexed through the cached y keys");
assert(scanData.includes("!layer.isEmpty()"),
  "clearing a block must skip the hash probe when the layer is already empty");
assert(!scanManager.includes("getOrDefault(currentDisplayLayer.get(), new ConcurrentHashMap<>())")
  && scanManager.includes("EMPTY_LAYER"),
  "the render path must not allocate a ConcurrentHashMap per frame for a missing layer");

// ---- 网页：坐标系、视口夹紧、连接状态、删除与拖拽 ----
assert(editor.includes("toWorld(state.mouseSX, state.mouseSY)"),
  "the coordinate readout must show world coordinates, not canvas pixels");
assert(!editor.includes('"MC 坐标: (" + state.mouseSX.toFixed(1)'),
  "the coordinate readout must not print screen pixels");
assert(editor.includes("const ratio = scale / fit.scale;"),
  "the editor viewport must recompute its offset after the scale is clamped");
assert(page.includes("const ratio = scale / nextView.scale;"),
  "the navigation viewport must recompute its offset after the scale is clamped");
assert(editor.includes("function applySyncChip(") && editor.includes("applySyncChip(state.gameConnected === true)"),
  "the sync chip must restore the last known connection state instead of always claiming a disconnect");
assert((editor.match(/state\.roads = state\.roads\.filter\(r => r\.pointIndices\.length >= 2\);/g) || []).length >= 2,
  "both the mouse and the keyboard delete paths must drop roads left with fewer than two points");
assert(editor.includes("if (dragUndoable) pushHistory();")
  && !editor.includes("if (state.movedDuringDrag) pushHistory();"),
  "the undo snapshot must be taken before a drag mutates state, not on mouseup");
assert(page.includes("没有可达路线"),
  "the navigation page must tell the user when no route can be found instead of showing an empty panel");

console.log("graphics and performance regression checks passed");
