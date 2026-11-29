"use strict";
// U1 · T-39 · REQ-209 每世界一条主干 + 版本全量保留（基线 v1.0-frozen）
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const LOADER = fs.readFileSync(
  path.join(__dirname, "../../main/java/path/tracing/client/RoadDataLoader.java"), "utf8");
const SERVER = fs.readFileSync(
  path.join(__dirname, "../../main/java/path/tracing/client/PathTracingWebServer.java"), "utf8");

function loadSlotBody() {
  const start = LOADER.indexOf("private static void loadFromSaveSlots");
  const s = start;
  assert.notEqual(s, -1, "未找到 loadFromSaveSlots（存档加载入口）");
  const brace = LOADER.indexOf("{", s);
  let depth = 0;
  for (let i = brace; i < LOADER.length; i++) {
    if (LOADER[i] === "{") depth++;
    if (LOADER[i] === "}" && --depth === 0) return LOADER.slice(brace, i + 1);
  }
  throw new Error("加载入口未闭合");
}

const results = [];
function check(id, label, fn) {
  try { fn(); results.push({ id, label, ok: true }); }
  catch (e) { results.push({ id, label, ok: false, why: e.message }); }
}

check("REQ-209", "[正常] 加载按世界标识过滤", () => {
  assert(/worldId/.test(LOADER),
    "实际：加载器无 worldId 过滤，任意世界的存档都会被当成同一份主干");
});

check("REQ-209", "[正常] 不再按 time 全局取最大", () => {
  const body = loadSlotBody();
  assert(!/compareLong|time/.test(body) || /worldId/.test(body),
    "实际：加载入口只按 time 取最新（现状），没有世界分区");
});

check("REQ-209", "[边界-0 版本] 无存档时返回空图", () => {
  assert(/Collections\.emptyList\(\)|new ArrayList<>\(\)/.test(LOADER),
    "实际：无空图返回路径");
});

check("REQ-209 # legacy-behavior", "[版本全量保留] 审批不删除旧版本文件", () => {
  const approveStart = SERVER.indexOf("handleSaveSlotsApi");
  assert.notEqual(approveStart, -1, "未找到存档接口");
  const body = SERVER.slice(approveStart);
  assert(!/Files\.delete/.test(body.split("private static").slice(0, 6).join("")),
    "实际：审批路径出现 Files.delete，违反「版本全量保留」");
});

let failed = 0;
for (const r of results) {
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.id}  ${r.label}${r.ok ? "" : "  <- " + r.why}`);
  if (!r.ok) failed++;
}
console.log(`T-39 / REQ-209: ${results.length - failed}/${results.length} passed`);
process.exitCode = failed ? 1 : 0;
