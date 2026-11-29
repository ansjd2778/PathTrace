"use strict";
// 运行时实测：以两种缩放各跑一遍绘制，检查图元尺寸"固定不随缩放变化"。
// 当前规格：道路/连接段线宽、节点圆圈与环、名称、轮廓、顶点、网格、箭头、
//           玩家三角与其白边——全部固定为屏幕尺寸。
// 纯文本断言看不出"实际画出来多大"，所以这里真的执行绘制函数并记录设置值。
const path = require("path");
const fs = require("fs");
const vm = require("vm");
const assert = require("assert");

const source = fs.readFileSync(
  path.join(__dirname, "../../main/resources/webroot/path-editor.js"), "utf8");

function extractFunction(name) {
  const start = source.indexOf("function " + name + "(");
  assert(start >= 0, "找不到函数 " + name);
  let depth = 0;
  for (let i = start; i < source.length; i++) {
    if (source[i] === "{") depth++;
    if (source[i] === "}" && --depth === 0) return source.slice(start, i + 1);
  }
  throw new Error("函数体未闭合: " + name);
}

function makeRecorder() {
  const rec = { fonts: [], strokes: [], arcs: [] };
  const t = { a: 1, d: 1, stack: [] };
  const ctx = {
    lineWidth: 1, font: "10px sans-serif", strokeStyle: "", fillStyle: "",
    textAlign: "", textBaseline: "", lineCap: "", lineJoin: "", shadowBlur: 0, shadowColor: "",
    save() { t.stack.push({ a: t.a, d: t.d }); },
    restore() { const s = t.stack.pop(); if (s) { t.a = s.a; t.d = s.d; } },
    setTransform(a, b, c, d) { t.a = a; t.d = d; },
    scale(sx, sy) { t.a *= sx; t.d *= sy; },
    translate() {}, rotate() {}, beginPath() {}, moveTo() {}, lineTo() {},
    closePath() {}, fill() {}, strokeRect() {}, fillRect() {}, clearRect() {}, setLineDash() {},
    stroke() { rec.strokes.push({ lw: ctx.lineWidth * t.a, style: ctx.strokeStyle }); },
    arc(x, y, r) { rec.arcs.push(r * t.a); },
    fillText() {}, measureText: () => ({ width: 30 }),
    set font(v) { this._font = v; rec.fonts.push(v); },
    get font() { return this._font; }
  };
  return { ctx, rec };
}

const sandboxState = {
  elevationLayer: "GROUND",
  view: { scale: 1.2 },
  layers: { path: true, labels: true },
  mode: "pan",
  activeRoadIndex: 0,
  selectedNodeIndices: [],
  connectAnchor: -1,
  settings: { showPlayerPosition: true },
  playerPosition: { x: 5, z: 5, yaw: 0 },
  mapWidth: 800, mapHeight: 600,
  nodes: [{ x: 0, z: 0 }, { x: 40, z: 0 }, { x: 80, z: 20 }],
  roads: [{ pointIndices: [0, 1, 2], elevationLayer: "GROUND", visible: true, closed: false,
    name: "测试路", labelFontSize: 12, roadWidth: 6, lanes: 2 }],
  connections: [], savedDistricts: [], savedBuildings: [],
  districtLabelBoxes: [], buildingLabelBoxes: [], roadLabelBoxes: []
};

const EXTRACT = [
  "defaultRoadWidth", "effectiveRoadWidth", "connectionVisualWidth",
  "zoomSizeScale", "zoomPx", "roadLabelFontPx",
  "drawPath", "drawRoadLabelOverlay", "drawPlayerMarker", "getRoadLabelWorldPos"
];

function runAtScale(scale) {
  const { ctx, rec } = makeRecorder();
  sandboxState.view.scale = scale;
  const sandbox = {
    state: sandboxState, ctx, console, Math, Number, Set, Map, Array, JSON,
    window: { devicePixelRatio: 1 },
    toScreen: (x, z) => ({ x: x * scale, y: z * scale }),
    toWorld: (sx, sy) => ({ x: sx / scale, z: sy / scale }),
    nodeElevationLayer: n => n?.elevationLayer || "GROUND",
    roadElevationLayer: r => r?.elevationLayer || "GROUND",
    isCurrentLayerRoad: r => (r?.elevationLayer || "GROUND") === sandboxState.elevationLayer,
    isLayerTransition: () => false,
    isCrossLayerConnection: () => false,
    connectionTouchesLayer: () => true,
    escapeHtml: s => String(s ?? ""),
    roadDisplayName: r => (r?.name || "").split("|")[0]
  };
  vm.createContext(sandbox);
  for (const name of EXTRACT) vm.runInContext(extractFunction(name), sandbox);
  sandbox.drawPath();
  sandbox.drawRoadLabelOverlay();
  sandbox.drawPlayerMarker();
  return rec;
}

const LO = 1.2, HI = 6;
// 当前规格：所有图元固定屏幕尺寸，因此任意缩放下的尺寸倍率都必须是 1。
const ZOOM_RATIO = 1;
const lo = runAtScale(LO);
const hi = runAtScale(HI);

function px(font) {
  const m = /([\d.]+)px/.exec(String(font));
  return m ? parseFloat(m[1]) : NaN;
}
function check(valuesLo, valuesHi, expectedRatio, label) {
  assert(valuesLo.length > 0, label + "：没有记录到任何值");
  assert.equal(valuesLo.length, valuesHi.length, label + "：两次绘制的设置次数应一致");
  for (let i = 0; i < valuesLo.length; i++) {
    const a = valuesLo[i], b = valuesHi[i];
    if (!(a > 0)) continue;
    assert(Math.abs(b / a - expectedRatio) < 0.05,
      `${label} 第 ${i} 项倍率应为 ${expectedRatio}，实际 ${(b / a).toFixed(2)}（${a} -> ${b}）`);
  }
}

// ---- 名称类：必须固定屏幕尺寸（不随缩放变化）----
check(lo.fonts.map(px), hi.fonts.map(px), 1, "名称字号（节点/道路/区域/建筑）应固定");

// ---- 图元类：同样必须固定（不随缩放变化）----
check(lo.arcs, hi.arcs, ZOOM_RATIO, "半径（节点圆圈/选中环/吸附圈/顶点）应固定");
const loStrokes = lo.strokes.filter(s => String(s.style).toLowerCase() !== "#ffffff");
const hiStrokes = hi.strokes.filter(s => String(s.style).toLowerCase() !== "#ffffff");
check(loStrokes.map(s => s.lw), hiStrokes.map(s => s.lw), ZOOM_RATIO,
  "描边宽度（道路/连接段/轮廓/网格/箭头）应固定");

// ---- 玩家三角的白边：固定屏幕尺寸 ----
const whiteLo = lo.strokes.filter(s => String(s.style).toLowerCase() === "#ffffff");
const whiteHi = hi.strokes.filter(s => String(s.style).toLowerCase() === "#ffffff");
assert(whiteLo.length > 0 && whiteHi.length > 0, "应当记录到玩家三角的白色描边");
check(whiteLo.map(s => s.lw), whiteHi.map(s => s.lw), 1, "玩家三角白边应固定");

// ---- 玩家三角本身：固定屏幕尺寸（不得再有缩放变换）----
const markerSrc = extractFunction("drawPlayerMarker");
assert(!/^\s*ctx\.scale\(/m.test(markerSrc),
  "玩家三角不得再套缩放变换（要求固定尺寸）");

console.log("editor-zoom-runtime tests passed");
