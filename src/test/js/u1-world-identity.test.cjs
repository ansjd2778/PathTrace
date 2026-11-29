"use strict";
// U1 · T-32 · REQ-039 世界标识 = 内部稳定 ID + 文件夹名显示名（基线 v1.0-frozen）
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const SERVER = fs.readFileSync(
  path.join(__dirname, "../../main/java/path/tracing/client/PathTracingWebServer.java"), "utf8");
const LOADER = fs.readFileSync(
  path.join(__dirname, "../../main/java/path/tracing/client/RoadDataLoader.java"), "utf8");
const ROOT = path.join(__dirname, "../../..");

function exists(rel) { return fs.existsSync(path.join(ROOT, rel)); }

const results = [];
function check(id, label, fn) {
  try { fn(); results.push({ id, label, ok: true }); }
  catch (e) { results.push({ id, label, ok: false, why: e.message }); }
}

check("REQ-039", "[正常] 存在世界内部 ID 的持久化载体", () => {
  const hasFile = exists("src/main/config/path-tracing/worlds.json")
    || exists("config/path-tracing/worlds.json");
  const hasCode = /worlds\.json/.test(SERVER) || /worlds\.json/.test(LOADER);
  assert(hasFile || hasCode,
    "实际：全仓无 worlds.json 引用，也无世界内部 ID 的持久化实现");
});

check("REQ-039", "[正常] 存档 schema 含世界标识字段", () => {
  assert(/worldId|worldIdentifier/.test(SERVER),
    "实际：存档写入路径（:1093-1117）无 worldId 字段");
});

check("REQ-039", "[正常] 显示名与内部键分离", () => {
  assert(/displayName|folderName|worldFolder/.test(SERVER + LOADER),
    "实际：无「文件夹名作显示名」的字段或映射");
});

check("REQ-039", "[边界-重启] ID 来自持久化而非每次生成", () => {
  assert(/Files\.write|Files\.newBufferedWriter|writeString/.test(SERVER)
    && /worlds\.json/.test(SERVER),
    "实际：写入 worldId 的持久化代码不存在，重启后会重新生成");
});

check("REQ-039", "[边界-改名] 改名不改 ID", () => {
  // 基线："改名=ID 不变"。以「内部 ID 不入文件夹名键」为可观测判据。
  assert(/worldId/.test(LOADER) && !/new File\(.*getName\(\).*worldId/.test(LOADER),
    "实际：加载器未使用独立 worldId，改名会改变归属键");
});

let failed = 0;
for (const r of results) {
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.id}  ${r.label}${r.ok ? "" : "  <- " + r.why}`);
  if (!r.ok) failed++;
}
console.log(`T-32 / REQ-039: ${results.length - failed}/${results.length} passed`);
process.exitCode = failed ? 1 : 0;
