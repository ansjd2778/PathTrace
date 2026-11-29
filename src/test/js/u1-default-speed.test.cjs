"use strict";
// U1 · T-22 · REQ-011 缺 speed 时一般道路 40、小巷 20（基线 v1.0-frozen）
// 【首批含 1 条 Should】REQ-011 优先级为 Should。
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const FILE = path.join(__dirname, "../../main/java/path/tracing/client/RoadDataLoader.java");
const src = fs.readFileSync(FILE, "utf8");

function methodBody(name) {
  const start = src.indexOf("private static int " + name + "(");
  assert.notEqual(start, -1, name + " 不存在");
  const brace = src.indexOf("{", start);
  let depth = 0;
  for (let i = brace; i < src.length; i++) {
    if (src[i] === "{") depth++;
    if (src[i] === "}" && --depth === 0) return src.slice(brace, i + 1);
  }
  throw new Error(name + " 未闭合");
}

const results = [];
function check(id, label, fn) {
  try { fn(); results.push({ id, label, ok: true }); }
  catch (e) { results.push({ id, label, ok: false, why: e.message }); }
}
function skip(id, label, why) { results.push({ id, label, ok: null, why }); }

check("REQ-011", "[正常] LANE 缺省 20", () => {
  const body = methodBody("defaultSpeedLimit");
  assert(/case LANE:\s*return 20;/.test(body),
    "实际：defaultSpeedLimit 中 LANE 不是 20（现状 :549 为 30）");
});

check("REQ-011", "[正常] 一般道路缺省 40", () => {
  const body = methodBody("defaultSpeedLimit");
  assert(/default:\s*return 40;/.test(body),
    "实际：defaultSpeedLimit 的 default 分支不是 40（现状 :550 为 50）");
});

check("REQ-011", "[0] speed=0 按缺省而非夹成 1", () => {
  assert(!/Math\.max\(1,\s*road\.get\("speed"\)/.test(src),
    "实际：`Math.max(1, road.get(\"speed\").getAsInt())`（:310）把 0 夹成 1，未按等级缺省");
});

check("REQ-011", "[负数] speed<0 按缺省而非夹成 1", () => {
  assert(/get\("speed"\)\.getAsInt\(\)\s*>\s*0/.test(src),
    "实际：不存在 `speed > 0` 的正值判定，负数同样被夹成 1");
});

check("REQ-011", "[超长] speed=241 按等级缺省", () => {
  assert(/get\("speed"\)\.getAsInt\(\)\s*<=\s*240/.test(src),
    "实际：限速取值未排除「大于 240 视为超长」的情形（REQ-011 边界已定：>240 按等级缺省）");
});

let failed = 0, skipped = 0;
for (const r of results) {
  const tag = r.ok === null ? "SKIP" : r.ok ? "PASS" : "FAIL";
  console.log(`${tag}  ${r.id}  ${r.label}${r.ok === false ? "  <- " + r.why : r.ok === null ? "  (" + r.why + ")" : ""}`);
  if (r.ok === false) failed++;
  if (r.ok === null) skipped++;
}
console.log(`T-22 / REQ-011 (Should): ${results.length - failed - skipped}/${results.length - skipped} passed, ${skipped} skipped`);
process.exitCode = failed ? 1 : 0;
