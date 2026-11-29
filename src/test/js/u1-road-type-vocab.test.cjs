"use strict";
// U1 · T-45 · REQ-220 空间类型 5 值人工指定 + 删除 rampMode 字段（基线 v1.0-frozen）
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const ROOT = path.join(__dirname, "../../..");
const LOADER = fs.readFileSync(
  path.join(__dirname, "../../main/java/path/tracing/client/RoadDataLoader.java"), "utf8");
const EDITOR_JS = fs.readFileSync(
  path.join(__dirname, "../../main/resources/webroot/path-editor.js"), "utf8");
const EDITOR_HTML = fs.readFileSync(
  path.join(__dirname, "../../main/resources/webroot/path-editor.html"), "utf8");

function normalizeBody() {
  const start = LOADER.indexOf("private static String normalizeElevationLayer(");
  assert.notEqual(start, -1, "normalizeElevationLayer 不存在");
  const brace = LOADER.indexOf("{", start);
  let depth = 0;
  for (let i = brace; i < LOADER.length; i++) {
    if (LOADER[i] === "{") depth++;
    if (LOADER[i] === "}" && --depth === 0) return LOADER.slice(brace, i + 1);
  }
  throw new Error("normalizeElevationLayer 未闭合");
}

const results = [];
function check(id, label, fn) {
  try { fn(); results.push({ id, label, ok: true }); }
  catch (e) { results.push({ id, label, ok: false, why: e.message }); }
}

check("REQ-220", "[正常] 类型词表含 TUNNEL", () => {
  const body = normalizeBody();
  assert(/"TUNNEL"/.test(body),
    "实际：类型归一化只接受 GROUND/ELEVATED/UNDERGROUND，TUNNEL 会被归一成 GROUND（:531-536）");
});

check("REQ-220", "[正常] 类型词表含 RAMP（匝道成为类型而非布尔）", () => {
  const body = normalizeBody();
  assert(/"RAMP"/.test(body),
    "实际：RAMP 不在类型归一化内，匝道仍由 rampMode 布尔表达");
});

check("REQ-220", "[正常] 非法类型被拒绝", () => {
  assert(/不支持的道路类型|非法类型|invalid road type/i.test(LOADER),
    "实际：无非法类型拒绝分支（现状是静默归一为 GROUND）");
});

check("REQ-220", "[清理] rampMode 引用数归零（java + webroot）", () => {
  const javaCount = (LOADER.match(/rampMode/g) || []).length;
  const jsCount = (EDITOR_JS.match(/rampMode/g) || []).length;
  const htmlCount = (EDITOR_HTML.match(/rampMode|popRoadRampMode/g) || []).length;
  assert(javaCount + jsCount + htmlCount === 0,
    `实际：rampMode 仍被引用 java=${javaCount} js=${jsCount} html=${htmlCount}`);
});

check("REQ-220", "[边界-旧值] 旧 elevationLayer 值清空而非沿用", () => {
  assert(!/elevationLayer/.test(LOADER) || /roadType/.test(LOADER),
    "实际：加载器仍以 elevationLayer 为类型来源，未切换到人工 roadType");
});

let failed = 0;
for (const r of results) {
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.id}  ${r.label}${r.ok ? "" : "  <- " + r.why}`);
  if (!r.ok) failed++;
}
console.log(`T-45 / REQ-220: ${results.length - failed}/${results.length} passed`);
process.exitCode = failed ? 1 : 0;
