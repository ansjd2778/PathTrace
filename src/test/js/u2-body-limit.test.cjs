"use strict";
// U2 · T-18 补充 · REQ-046 请求体 16 MiB 边界（不真写大文件，用流长度桩）
// T-18 原文件不改；本文件只补边界值验证。
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const F = require("./u2-fixtures.cjs");

const SERVER = fs.readFileSync(
  path.join(__dirname, "../../main/java/path/tracing/client/PathTracingWebServer.java"), "utf8");

const LIMIT_EXPR = /MAX_REQUEST_BODY_BYTES\s*=\s*16\s*\*\s*1024\s*\*\s*1024/;
const LIMIT = 16 * 1024 * 1024;

const results = [];
function check(id, label, fn) { try { fn(); results.push({ id, label, ok: true }); } catch (e) { results.push({ id, label, ok: false, why: e.message }); } }

check("T-18/REQ-046", "[契约] 上限常量为 16 MiB", () => {
  assert(LIMIT_EXPR.test(SERVER),
    "实际：:47 未按 16*1024*1024 定义上限");
});

check("T-18/REQ-046", "[契约] content-length 判定使用严格大于（恰好 16 MiB 通过）", () => {
  assert(/Long\.parseLong\(contentLength\)\s*>\s*MAX_REQUEST_BODY_BYTES/.test(SERVER),
    "实际：:224 比较符不是 `>`，恰好 16 MiB 会被误拒");
});

check("T-18/REQ-046", "[契约] 超限返回 413 且给出中文原因", () => {
  assert(/sendText\(ex,\s*413,\s*"text\/plain",\s*"请求体过大"\)/.test(SERVER),
    "实际：:167 的 413 分支文案或状态码不符");
});

check("T-18/REQ-046", "[桩] 边界语义：16 MiB 通过、16 MiB+1 拒绝", () => {
  const op = SERVER.match(/Long\.parseLong\(contentLength\)\s*(>|>=)\s*MAX_REQUEST_BODY_BYTES/);
  assert.ok(op, "未提取到比较符");
  const exceeds = op[1] === ">" ? (n) => n > LIMIT : (n) => n >= LIMIT;
  assert.equal(exceeds(LIMIT), false, "恰好 16 MiB 应通过");
  assert.equal(exceeds(LIMIT + 1), true, "16 MiB + 1 应拒绝");
});

check("T-18/REQ-046", "[桩] 流长度桩不分配内存且可分段读取", () => {
  const s = F.stubStream(LIMIT);
  let total = 0, n;
  do { n = s.read(1 << 20); total += n; } while (n > 0);
  assert.equal(total, LIMIT, "桩读取总量应等于声明长度");
  assert.equal(s.read(1), 0, "读尽后应返回 0");
});

let failed = 0;
for (const r of results) {
  const tag = r.ok === null ? "SKIP" : r.ok ? "PASS" : "FAIL";
  console.log(`${tag}  ${r.id}  ${r.label}${r.ok === false ? "  <- " + r.why : ""}`);
  if (r.ok === false) failed++;
}
console.log(`U2-body-limit: ${results.length - failed}/${results.length} passed`);
process.exitCode = failed ? 1 : 0;
