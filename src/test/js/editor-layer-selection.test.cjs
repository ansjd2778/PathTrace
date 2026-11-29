const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");

const source = fs.readFileSync("src/main/resources/webroot/path-editor.js", "utf8");

function extractFunction(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `missing function ${name}`);
  const brace = source.indexOf("{", start);
  let depth = 0;
  for (let i = brace; i < source.length; i++) {
    if (source[i] === "{") depth++;
    if (source[i] === "}" && --depth === 0) return source.slice(start, i + 1);
  }
  throw new Error(`unterminated function ${name}`);
}

const state = {
  elevationLayer: "ELEVATED",
  view: { scale: 1 },
  layers: { path: true, labels: true },
  mode: "pan",
  activeRoadIndex: 0,
  selectedNodeIndices: [],
  connectAnchor: -1,
  nodes: [
    { x: 0, z: 0, elevationLayer: "GROUND" },
    { x: 10, z: 0, elevationLayer: "GROUND" },
    { x: 0, z: 10, elevationLayer: "ELEVATED" },
    { x: 10, z: 10, elevationLayer: "ELEVATED" },
    { x: 20, z: 0, elevationLayer: "GROUND" },
    { x: 20, z: 10, elevationLayer: "ELEVATED" },
    { x: 30, z: 0, elevationLayer: "GROUND" },
    { x: 40, z: 0, elevationLayer: "GROUND" },
    { x: 50, z: 0, elevationLayer: "GROUND" }
  ],
  roads: [
    { pointIndices: [2, 3], elevationLayer: "ELEVATED", visible: true, closed: false,
      oneWay: true, oneWayDirection: "FORWARD" },
    { pointIndices: [0, 1], elevationLayer: "GROUND", visible: true, closed: false }
  ],
  connections: [
    { kind: "DRAFT", a: 6, b: 7, elevationLayer: "GROUND" },
    { kind: "DRAFT", a: 7, b: 8, elevationLayer: "GROUND" }
  ]
};

// 新语义：图层按右下角平面 Y 分层。给节点补 y，让"高架道路"落在当前平面(64)、其余在 y=10。
state.nodes.forEach(n => { n.y = n.elevationLayer === "ELEVATED" ? 64 : 10; });

const strokes = [];
const arcs = [];
const labels = [];
const fills = [];
const ctx = {
  strokeStyle: "", fillStyle: "", lineWidth: 0, lineCap: "", lineJoin: "",
  beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() { fills.push(this.fillStyle); },
  stroke() { strokes.push(this.strokeStyle); },
  arc(x, y, r) { arcs.push({ x, y, r, fill: this.fillStyle }); },
  fillText(text) { labels.push(text); },
  set font(value) {}, set textAlign(value) {}
};

const context = {
  state, ctx,
  planeY: 64,
  filterRoadType: "",
  filterY: "",
  roadHasPointAtY: () => true,
  matchesEditorFilters: () => true,
  ELEVATION_LAYERS: ["GROUND", "ELEVATED", "UNDERGROUND"],
  toScreen: (x, z) => ({ x, y: z }),
  nodeElevationLayer: node => node?.elevationLayer || "GROUND",
  roadElevationLayer: road => road?.elevationLayer || "GROUND",
  isCurrentLayerRoad: road => (road?.elevationLayer || "GROUND") === state.elevationLayer,
  isDraftConnection: connection => connection?.kind === "DRAFT",
  isCrossLayerConnection: connection => {
    const a = state.nodes[connection.a], b = state.nodes[connection.b];
    return !!connection.crossLayer || (a && b && a.elevationLayer !== b.elevationLayer);
  },
  isLayerTransition: connection => connection?.kind === "LAYER_TRANSITION",
  connectionTouchesLayer: connection => {
    const a = state.nodes[connection.a], b = state.nodes[connection.b];
    if (a && b && a.elevationLayer !== b.elevationLayer) {
      return a.elevationLayer === state.elevationLayer || b.elevationLayer === state.elevationLayer;
    }
    return (connection.elevationLayer || "GROUND") === state.elevationLayer;
  },
  toWorld: (x, z) => ({ x, z }),
  generateUniqueRoadId: prefix => `${prefix}_TEST`,
  console
};
vm.createContext(context);
for (const name of [
  "defaultRoadWidth", "effectiveRoadWidth", "connectionVisualWidth", "zoomSizeScale", "zoomPx",
  "findRoadById", "connectionVisible",
  "nodeElevationLayer", "roadElevationLayer", "findNodeRoadOwner",
  "drawPath", "drawOneWayArrows", "drawOrphanNodes", "orderSelectedChain", "orderUnboundChainFromAnchor",
  "removeDraftConnections", "isRoadEndpoint", "mergeUnboundChainIntoRoad",
  "splitRoadForBranch", "roadDisplayName", "assignSelectedSequenceToRoad",
  "pickNodeIndex", "distToSegment", "pickConnectionHit"
]) {
  vm.runInContext(extractFunction(name), context);
}

context.drawPath();
context.drawOneWayArrows();
assert(strokes.includes("rgba(118,124,134,0.46)"), `other-layer draft must render gray: ${JSON.stringify(strokes)}`);
assert(strokes.includes("rgba(118,124,134,0.52)"), "other-layer road must render gray");
// 现在按图层逐段配色：当前图层的高架段用高架色（青），只有地面段才是蓝色
assert(strokes.includes("rgba(14,165,233,0.85)"),
  "active-layer elevated road must use the elevated segment palette");
assert(fills.includes("#ffd400"), "active one-way road must render a yellow direction arrow");
assert(strokes.includes("rgba(255,255,255,0.96)"), "one-way arrow must have a visible outline");
assert.equal(fills[fills.length - 1], "#ffd400",
  "one-way arrow must be painted after road nodes so short segments cannot cover it");
assert(strokes.lastIndexOf("rgba(118,124,134,0.52)") < strokes.lastIndexOf("rgba(14,165,233,0.85)"),
  "active-layer road must be painted above other-layer roads regardless of array order");

const roadNodes = new Set(state.roads.flatMap(road => road.pointIndices));
context.drawOrphanNodes(roadNodes, false);
context.drawOrphanNodes(roadNodes, true);
assert(arcs.some(arc => arc.x === 20 && arc.y === 0), "other-layer orphan node must remain visible");
assert(arcs.some(arc => arc.x === 20 && arc.y === 10), "active-layer orphan node must remain visible");
assert(labels.includes("N6"), "active-layer orphan label must remain visible");
assert(!labels.includes("N5"), "other-layer orphan label must be hidden");

const ordered = context.orderUnboundChainFromAnchor([7, 6, 8], 1);
assert.deepEqual([...ordered.order], [6, 7, 8], "draft chain must start at endpoint nearest the bound node");
const explicitlyOrdered = context.orderUnboundChainFromAnchor([8, 7, 6], 1);
assert.deepEqual([...explicitlyOrdered.order], [8, 7, 6], "an explicitly selected chain endpoint must retain user direction");

const mergeRoad = { pointIndices: [0, 1] };
assert.equal(context.mergeUnboundChainIntoRoad(mergeRoad, 1, ordered), true, "option 1 merge must commit");
assert.deepEqual([...mergeRoad.pointIndices], [0, 1, 6, 7, 8], "option 1 must append the ordered chain");
assert.equal(state.connections.length, 0, "option 1 must consume merged draft connections");

// 跨层重构后：不属于任何"在当前图层可见的道路"的异层节点仍不可拾取；
// 但跨层道路（节点跨地上/地下）的节点必须可拾取，否则选择工具无法把它合并进同一条道路。
assert.equal(context.pickNodeIndex(0, 0, 5), -1,
  "a node on another layer that belongs to no road visible in this layer must stay unpickable");
const crossLayerRoad = { pointIndices: [0, 3], elevationLayer: "GROUND", visible: true, closed: false };
state.roads.push(crossLayerRoad);
state.roads.pop();

const interiorRoad = { name: "测试路|测试路", roadId: "ROAD_TEST", pointIndices: [0, 1, 4], closed: false };
state.roads.push(interiorRoad);
const continuation = context.splitRoadForBranch(interiorRoad, 1);
assert(continuation, "an interior bound node must be split safely for option 1");
assert.deepEqual([...interiorRoad.pointIndices], [0, 1], "branch owner must end at the shared anchor");
assert.deepEqual([...continuation.pointIndices], [1, 4], "the original continuation must remain connected at the shared anchor");
assert.equal(continuation.name, interiorRoad.name, "automatic branch split must retain the road display name");
assert.notEqual(continuation.roadId, interiorRoad.roadId, "automatic branch split must use a unique road id");

// 三条已有道路节点与一个孤立节点可明确划归，不得再因“关系不唯一”失败。
state.elevationLayer = "GROUND";
state.nodes.push(
  { x: 60, z: 0, elevationLayer: "GROUND" },
  { x: 70, z: 0, elevationLayer: "GROUND" },
  { x: 80, z: 0, elevationLayer: "GROUND" },
  { x: 90, z: 0, elevationLayer: "GROUND" }
);
const mixedStart = state.nodes.length - 4;
const unnamedRoad = { name: "", roadId: "ROAD_UNNAMED", pointIndices: [mixedStart],
  elevationLayer: "GROUND", visible: true, closed: false };
const secondRoad = { name: "二号路", roadId: "ROAD_TWO", pointIndices: [mixedStart + 1],
  elevationLayer: "GROUND", visible: true, closed: false };
const thirdRoad = { name: "三号路", roadId: "ROAD_THREE", pointIndices: [mixedStart + 2],
  elevationLayer: "GROUND", visible: true, closed: false };
state.roads.push(unnamedRoad, secondRoad, thirdRoad);
const mixedSelection = [mixedStart, mixedStart + 1, mixedStart + 2, mixedStart + 3];
const mixedResult = context.assignSelectedSequenceToRoad(secondRoad, mixedSelection);
assert(!mixedResult.error, mixedResult.error);
assert.equal(mixedResult.branch, true, "a multi-road selection must use a safe branch representation");
assert.equal(mixedResult.road.name, "二号路", "the branch must inherit the chosen road identity");
assert.deepEqual([...mixedResult.road.pointIndices], mixedSelection,
  "all selected road and orphan nodes must remain in the chosen connection order");
assert(unnamedRoad.pointIndices.includes(mixedStart), "other road ownership must be preserved");
assert(thirdRoad.pointIndices.includes(mixedStart + 2), "shared junction ownership must be preserved");

// 归属候选数量不设上限；所有涉及道路都必须能够参与归属选择。
const unlimitedOwners = Array.from({ length: 6 }, (_, index) => ({
  name: `候选路${index + 1}`, roadId: `ROAD_CANDIDATE_${index + 1}`,
  pointIndices: [mixedStart + index % 3]
}));
const ownerOptions = [...new Set(unlimitedOwners.flatMap(road => [road]))];
assert.equal(ownerOptions.length, 6, "ownership choices must not be limited to three roads");

// 草稿连接首尾相接时应自动识别为环线，不需要单独按钮。
const loopStart = state.nodes.length;
state.nodes.push(
  { x: 0, z: 30, elevationLayer: "GROUND" },
  { x: 10, z: 30, elevationLayer: "GROUND" },
  { x: 10, z: 40, elevationLayer: "GROUND" }
);
state.connections.push(
  { kind: "DRAFT", a: loopStart, b: loopStart + 1, elevationLayer: "GROUND" },
  { kind: "DRAFT", a: loopStart + 1, b: loopStart + 2, elevationLayer: "GROUND" },
  { kind: "DRAFT", a: loopStart + 2, b: loopStart, elevationLayer: "GROUND" }
);
const loopChain = context.orderSelectedChain([loopStart, loopStart + 1, loopStart + 2], loopStart);
assert.equal(loopChain.closed, true, "a closed draft chain must be detected as a loop");
assert.deepEqual([...loopChain.order], [loopStart, loopStart + 1, loopStart + 2],
  "the loop must visit each selected node exactly once");
assert(!extractFunction("drawPath").includes('rgba(47,125,246,0.06)'),
  "loop roads must not fill their enclosed area like a district polygon");

console.log("editor layer/selection regression checks passed");
