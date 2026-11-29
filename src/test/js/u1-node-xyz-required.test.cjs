"use strict";
// U1 · T-46 · REQ-221 节点 XYZ 必填，缺 Y 三处分别拒绝（基线 v1.0-frozen）
// 三处：导入 / 保存(校验) / 加载。
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const POINTS = fs.readFileSync(
  path.join(__dirname, "../../main/java/path/tracing/client/ClientPathPointsManager.java"), "utf8");
const SERVER = fs.readFileSync(
  path.join(__dirname, "../../main/java/path/tracing/client/PathTracingWebServer.java"), "utf8");
const LOADER = fs.readFileSync(
  path.join(__dirname, "../../main/java/path/tracing/client/RoadDataLoader.java"), "utf8");

function methodBody(src, signature) {
  const start = src.indexOf(signature);
  assert.notEqual(start, -1, "未找到 " + signature);
  const brace = src.indexOf("{", start);
  let depth = 0;
  for (let i = brace; i < src.length; i++) {
    if (src[i] === "{") depth++;
    if (src[i] === "}" && --depth === 0) return src.slice(brace, i + 1);
  }
  throw new Error(signature + " 未闭合");
}

const results = [];
function check(id, label, fn) {
  try { fn(); results.push({ id, label, ok: true }); }
  catch (e) { results.push({ id, label, ok: false, why: e.message }); }
}

check("REQ-221", "[导入] 缺 Y 不得回落 64", () => {
  assert(!/:\s*64\s*;/.test(POINTS),
    "实际：ClientPathPointsManager:135 为 `c.size() >= 3 ? c.get(1).getAsInt() : 64`，缺 Y 时回落 64");
});

check("REQ-221", "[保存] 校验拒绝缺 Y 的节点", () => {
  const body = methodBody(SERVER, "private static String validateRoadSnapshot");
  assert(/node/i.test(body) && /(?:缺少|必须|missing)[^\n]{0,12}[Yy]|"y"/.test(body),
    "实际：validateRoadSnapshot 只校验道路与连接，未校验节点 Y（:672-731）");
});

check("REQ-221", "[加载] 不得回落到图层默认 Y", () => {
  assert(!LOADER.includes("defaultLayerY"),
    "实际：RoadDataLoader:538-542 仍以 defaultLayerY 回落（:315,:345-346,:524-528）");
});

check("REQ-221", "[加载] 缺 Y 视为非法存档", () => {
  assert(!/Double\.isNaN\(nodeY\[[^\]]+\]\)\s*\?/.test(LOADER),
    "实际：加载器对 NaN 的 y 使用三元回退，而非判为非法存档");
});

check("REQ-221", "[边界] Y 来源为编辑平面/导入，不推导", () => {
  assert(/defaultY|defaultLayerY/.test(LOADER) === false,
    "实际：仍存在按图层推导 Y 的默认值路径");
});

let failed = 0;
for (const r of results) {
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.id}  ${r.label}${r.ok ? "" : "  <- " + r.why}`);
  if (!r.ok) failed++;
}
console.log(`T-46 / REQ-221: ${results.length - failed}/${results.length} passed`);
process.exitCode = failed ? 1 : 0;
