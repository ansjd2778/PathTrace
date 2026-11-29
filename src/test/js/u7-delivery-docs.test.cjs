"use strict";
// U7 · T-86(REQ-026) / T-87(REQ-028) / T-88(REQ-031) —— 文档与交付
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const F = require("./u6u7-fixtures.cjs");

const INDEX_HTML = fs.readFileSync(path.join(F.ROOT, "src/main/resources/webroot/index.html"), "utf8");

const results = [];
function check(id, label, fn) { try { fn(); results.push({ id, label, ok: true }); } catch (e) { results.push({ id, label, ok: false, why: e.message }); } }

// ---- T-86 / REQ-026 manifest 机器可解析 ----
check("T-86/REQ-026", "[契约] manifest 每条记录为单行（同时含分隔符与 SHA256）", () => {
  const recs = F.manifestRecords(F.readManifest());
  assert.ok(recs.length > 0, "manifest 无可识别的 jar 记录行");
  const bad = recs.filter((l) => !(l.includes("|") && /[0-9a-f]{64}/i.test(l)));
  assert.equal(bad.length, 0,
    `实际：${bad.length}/${recs.length} 条 jar 记录不是「单行 + 分隔符 + SHA256」格式（现状为多行块），首条异常：${JSON.stringify((bad[0] || "").slice(0, 70))}`);
});

check("T-86/REQ-026", "[契约] 记录数与含 SHA256 的行数一致", () => {
  const recs = F.manifestRecords(F.readManifest());
  const withSha = recs.filter((l) => /[0-9a-f]{64}/i.test(l));
  assert.equal(recs.length, withSha.length,
    `实际：${recs.length} 条记录中仅 ${withSha.length} 条同行含 SHA256（其余把 SHA256 写在续行）`);
});

// ---- T-87 / REQ-028 PMCMS 标注 ----
check("T-87/REQ-028", "[契约] PMCMS/简介.txt 标注「参考遗留」", () => {
  const intro = F.readPmcmsIntro();
  assert.notEqual(intro, null, "实际：PMCMS/简介.txt 不存在");
  assert(/参考遗留/.test(intro), "实际：简介.txt 未标注「参考遗留」");
});

// ---- T-88 / REQ-031 index.html 标注 ----
check("T-88/REQ-031", "[契约] index.html 顶部标注「参考遗留」", () => {
  assert(/参考遗留/.test(INDEX_HTML.slice(0, 3000)),
    "实际：index.html 首屏区域无「参考遗留」标注（:293-304 只有标题与说明）");
});

let failed = 0;
for (const r of results) {
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.id}  ${r.label}${r.ok ? "" : "  <- " + r.why}`);
  if (!r.ok) failed++;
}
console.log(`U7-delivery: ${results.length - failed}/${results.length} passed`);
process.exitCode = failed ? 1 : 0;
