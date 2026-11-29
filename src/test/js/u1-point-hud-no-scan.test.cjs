"use strict";
// U1 · T-19 · REQ-003 小地图只显示路径点（基线 v1.0-frozen，契约先行）
// 说明：本文件按冻结基线断言"目标行为"。U1 未实现前预期为红；红灯即实现清单。
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const FILE = path.join(__dirname, "../../main/java/path/tracing/client/ScanMapHudRenderer.java");
const src = fs.readFileSync(FILE, "utf8");

function panelBody() {
  const start = src.indexOf("private static void renderPointViewPanel");
  assert.notEqual(start, -1, "renderPointViewPanel 不存在");
  const brace = src.indexOf("{", start);
  let depth = 0;
  for (let i = brace; i < src.length; i++) {
    if (src[i] === "{") depth++;
    if (src[i] === "}" && --depth === 0) return src.slice(brace, i + 1);
  }
  throw new Error("renderPointViewPanel 未闭合");
}

const results = [];
function check(id, label, fn) {
  try { fn(); results.push({ id, label, ok: true }); }
  catch (e) { results.push({ id, label, ok: false, why: e.message }); }
}
function skip(id, label, why) { results.push({ id, label, ok: null, why }); }

check("REQ-003", "小地图不得绘制扫描层 (drawScanLayer)", () => {
  assert(!src.includes("drawScanLayer"),
    "实际：文件仍含 drawScanLayer —— 基线要求删除扫描子系统（REQ-002/REQ-003）");
});

check("REQ-003", "点数据来源为 ClientPathPointsManager", () => {
  assert(src.includes("ClientPathPointsManager"),
    "实际：未从 ClientPathPointsManager 取点");
});

check("REQ-003", "网格绘制保留", () => {
  assert(src.includes("drawGrid("), "实际：drawGrid 缺失");
});

check("REQ-003 # legacy-behavior", "[0 点] 仍无条件绘制玩家三角", () => {
  const body = panelBody();
  assert(!/points\.isEmpty\(\)\)\s*return/.test(body),
    "实际：面板存在「points 为空即 return」的提前返回，会跳过玩家三角");
  assert(/drawPlayer\(/.test(body), "实际：面板内未调用 drawPlayer");
});

check("REQ-003", "[超长列表] 只绘制最近 64 个点", () => {
  assert(/MAX_[A-Z_]*POINTS?\s*=\s*64|\.limit\(\s*64\s*\)|POINT[_A-Z]*LIMIT\s*=\s*64/.test(src),
    "实际：小地图无 64 点上限，drawPoints 对全部点逐个绘制（:280-300），基线要求只绘制最近 64 个");
});

let failed = 0, skipped = 0;
for (const r of results) {
  const tag = r.ok === null ? "SKIP" : r.ok ? "PASS" : "FAIL";
  console.log(`${tag}  ${r.id}  ${r.label}${r.ok === false ? "  <- " + r.why : r.ok === null ? "  (" + r.why + ")" : ""}`);
  if (r.ok === false) failed++;
  if (r.ok === null) skipped++;
}
console.log(`T-19 / REQ-003: ${results.length - failed - skipped}/${results.length - skipped} passed, ${skipped} skipped`);
process.exitCode = failed ? 1 : 0;
