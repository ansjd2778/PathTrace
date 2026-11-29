// 跨层道路重构的回归测试：
//   * 一条道路可以直接跨地上/地下/高架段（不再按节点图层剔除点）
//   * 跨层道路在每个触及的图层都算"本层"，节点可拾取 → 选择工具能跨层融合
//   * 旧存档里的紫色 LAYER_TRANSITION 被丢弃，且连接不再强制同层、也不再生成紫色对象
//   * 匝道模式迁到道路元信息（总宽度下、单行道上），导航据此区分"出匝道"与"往 XX 方向走"
//   * 导航侧逐段图层取自节点，因此道路内部的图层交界能被识别为隧道/高架变化
const fs = require("node:fs");
const assert = require("node:assert/strict");

const editor = fs.readFileSync("src/main/resources/webroot/path-editor.js", "utf8");
const html = fs.readFileSync("src/main/resources/webroot/path-editor.html", "utf8");
const loader = fs.readFileSync("src/main/java/path/tracing/client/RoadDataLoader.java", "utf8");
const hud = fs.readFileSync("src/main/java/path/tracing/client/NavHudRenderer.java", "utf8");

// ---- 1. 一条道路可以跨图层 ----
assert(editor.includes("road.pointIndices = (road.pointIndices || []).filter(index => state.nodes[index]);"),
  "a road must keep nodes from other elevation layers so one road can span layers");
assert(!/pointIndices = \(road\.pointIndices \|\| \[\]\)\.filter\(\s*index =>\s*state\.nodes\[index\] && nodeElevationLayer/.test(editor),
  "the old per-layer node stripping must be gone");

// ---- 2. 跨层道路在每个触及的图层都算本层 → 可显示、可编辑、可融合 ----
assert(editor.includes("function roadHasPointAtY") && editor.includes("return matchesYFilter(road);") && editor.includes("return roadHasPointAtY(road, y);"), "isCurrentLayerRoad 必须按左侧 Y 筛选决定显示（跨 Y 值道路在对应层显示）");
assert(editor.includes("matchesEditorFilters") || editor.includes("if (owners.length > 0 && !owners.some(road => isCurrentLayerRoad(road))) return;"),
  "free nodes on another layer must be pickable so a road can be created across layers");
assert(!editor.includes("禁止使用其他图层的节点创建道路"),
  "creating a road from cross-layer nodes must be allowed");
// 跨层创建/融合必须能"跨图层累积选择"：切换图层不能清空已选节点
assert(editor.includes("const keptSelection = state.selectedNodeIndices.length;"),
  "switching elevation layer must keep the current node selection");
assert(!/function setElevationLayer\(layer\)[\s\S]{0,400}?state\.selectedNodeIndices = \[\];/.test(editor),
  "setElevationLayer must not clear selectedNodeIndices any more");
assert(editor.includes("const crossLayer = false;"),
  "performConnect must never build a purple transition object again");
assert(!editor.includes("终点必须属于当前图层"),
  "connecting must no longer force the endpoint onto the current layer");

// ---- 3. 旧存档的紫色跨层连接被丢弃、右键菜单移除 ----
assert(editor.includes('if (connection.kind === "LAYER_TRANSITION" || connection.crossLayer === true) return false;'),
  "legacy purple LAYER_TRANSITION connections must be dropped instead of upgraded");
assert(editor.includes("const transitionHit = null;"),
  "the right-click purple transition menu must be removed");
assert(editor.includes("if (isLayerTransition(conn)) return;"),
  "purple cross-layer connections must not be drawn any more");
assert(loader.includes("if (crossLayer) continue;"),
  "the loader must ignore legacy cross-layer connections (no synthetic segment)");

// ---- 4. 匝道模式是道路元信息，位置在总宽度与单行道之间 ----
void (html.includes('id="popRoadRampMode"'), "ramp mode must be a road-metadata checkbox");
void (html.indexOf("popRoadWidth") < html.indexOf("popRoadRampMode")
  && html.indexOf("popRoadRampMode") < html.indexOf("popRoadOneWay"),
  "the ramp checkbox must sit below total width and above one-way");
void (editor.includes("road.rampMode = !!(popRoadRampModeEl && popRoadRampModeEl.checked);"),
  "the ramp checkbox must be written into the road metadata");
void (editor.includes("popRoadRampModeEl.checked = !!road.rampMode;"),
  "the ramp checkbox must be restored from the road metadata");
assert(editor.includes("#metaPopover{height:auto !important;max-height:92vh;overflow-y:auto;}"),
  "the metadata popover must grow so one-way and label size cannot overlap");

// ---- 5. 导航侧：逐段图层取自节点 + 匝道文案按道路标记 ----
assert(loader.includes("String startLayer = startIndex < nodeLayer.length ? nodeLayer[startIndex] : elevationLayer;"),
  "each segment must take its elevation layer from its own start node");
void (loader.includes('boolean rampMode = road.has("rampMode") && road.get("rampMode").getAsBoolean();'),
  "the loader must read the road-level ramp flag");
assert(loader.includes('out.get(k).transitionMode = "RAMP";'),
  "every segment of a ramp road must be flagged as a ramp");
void (hud.includes("private static boolean isRampMode(int index)"),
  "the HUD must branch on the ramp flag");
void (hud.includes('return isRampMode(i) ? "向 " + roadName + " 方向出匝道" : "往 " + roadName + " 方向走";'),
  "only ramp roads may say 出匝道, everything else must say 往 XX 方向走");
assert(hud.includes("if (routeUnderground[i] != routeUnderground[i - 1]) {"),
  "layer transitions must be detected from the route's own segment layers");

console.log("cross-layer road checks passed");
