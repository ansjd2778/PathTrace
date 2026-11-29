"use strict";
// U1 · T-20 · REQ-005 废弃一切基于 Y 或图层的类型推断（基线 v1.0-frozen）
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const HUD = fs.readFileSync(
  path.join(__dirname, "../../main/java/path/tracing/client/NavHudRenderer.java"), "utf8");

const results = [];
function check(id, label, fn) {
  try { fn(); results.push({ id, label, ok: true }); }
  catch (e) { results.push({ id, label, ok: false, why: e.message }); }
}

check("REQ-005", "已删除中位数地面参考 (groundRef)", () => {
  assert(!HUD.includes("groundRef"),
    "实际：NavHudRenderer 仍含 groundRef（y 中位数推断链，:522-540）");
});

check("REQ-005", "已删除隧道最短长度推断 (MIN_TUNNEL_METERS)", () => {
  assert(!HUD.includes("MIN_TUNNEL_METERS"),
    "实际：仍含 MIN_TUNNEL_METERS = 60.0（:818）");
});

check("REQ-005", "已删除短段平滑推断 (smoothShortRunsByDistance)", () => {
  assert(!HUD.includes("smoothShortRunsByDistance"),
    "实际：仍含 smoothShortRunsByDistance（:826）");
});

check("REQ-005", "已删除高度容差 - 10.0", () => {
  assert(!HUD.includes("groundRef - 10.0"),
    "实际：仍含 `y < groundRef - 10.0`（:536）");
});

check("REQ-005", "类型改由人工字段决定 (roadType)", () => {
  assert(HUD.includes("roadType"),
    "实际：NavHudRenderer 未读取任何人工类型字段（roadType 不存在于全仓）");
});

check("REQ-005", "[无 Y] 不因缺 Y 触发推断", () => {
  // 基线边界："无 Y=不推断"。推断链删除后该分支自然不存在，
  // 故本用例与上面 4 条同源；保留为显式边界断言以防回归。
  assert(!HUD.includes("Double.isNaN(groundRef)") && !HUD.includes("groundRef"),
    "实际：仅在 groundRef 存在时才可能对缺 Y 做推断，现 groundRef 仍在");
});

let failed = 0;
for (const r of results) {
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.id}  ${r.label}${r.ok ? "" : "  <- " + r.why}`);
  if (!r.ok) failed++;
}
console.log(`T-20 / REQ-005: ${results.length - failed}/${results.length} passed`);
process.exitCode = failed ? 1 : 0;
