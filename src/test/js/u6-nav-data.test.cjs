"use strict";
// U6 · T-85(REQ-029) / T-27(REQ-020) —— 铁路与导航
// 源码级断言；真实导航包下发与铁路筛选 UI 行为留阶段3。
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const F = require("./u6u7-fixtures.cjs");

const NAV = fs.readFileSync(path.join(F.ROOT, "src/main/resources/webroot/map-navigation.html"), "utf8");
const SERVER = fs.readFileSync(
  path.join(F.ROOT, "src/main/java/path/tracing/client/PathTracingWebServer.java"), "utf8");

const results = [];
function check(id, label, fn) { try { fn(); results.push({ id, label, ok: true }); } catch (e) { results.push({ id, label, ok: false, why: e.message }); } }

const dir = F.makeE2EDir("u6-");
try {
  check("U6-fixture", "[夹具] 存档目录含 1 份合法 + 1 份损坏", () => {
    const slots = path.join(dir, "save_slots");
    assert.equal(fs.readdirSync(slots).length, 2);
    assert.ok(JSON.parse(fs.readFileSync(path.join(slots, "SUB_good.json"), "utf8")).snapshot.nodes.length === 2);
    let threw = false;
    try { JSON.parse(fs.readFileSync(path.join(slots, "SUB_broken.json"), "utf8")); } catch (_) { threw = true; }
    assert.ok(threw, "损坏夹具应不可解析");
  });

  // ---- T-85 / REQ-029 导航页只读真实数据 ----
  check("T-85/REQ-029", "[契约] 导航页不引用 PMCMS 演示数据", () => {
    assert(!/loadDemoData|pmcms-demo|PMCMS/i.test(NAV),
      "实际：map-navigation.html 仍通过 loadDemoData()/PMCMS 取数（:1832 附近构造演示道路），与「只读真实数据」相反");
  });

  check("T-85/REQ-029", "[契约] 导航页从真实存档接口取数", () => {
    assert(/\/api\/saves/.test(NAV), "实际：导航页未调用真实存档接口");
  });

  // ---- T-27 / REQ-020 同源校验（分离式信任 X-Forwarded-Host） ----
  check("T-27/REQ-020", "[契约] 同源校验读取 X-Forwarded-Host", () => {
    assert(/X-Forwarded-Host/i.test(SERVER),
      "实际：:174-185 的 isTrustedOrigin 只比 origin 的 http 与端口，不读 X-Forwarded-Host，反向代理下会被判为跨源");
  });

  check("T-27/REQ-020", "[契约] 集成式仍按本机 http + 同端口", () => {
    assert(/isTrustedOrigin/.test(SERVER) && /origin/.test(SERVER),
      "实际：缺少本机同源判定");
  });
} finally {
  F.cleanup(dir);
}

let failed = 0;
for (const r of results) {
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.id}  ${r.label}${r.ok ? "" : "  <- " + r.why}`);
  if (!r.ok) failed++;
}
console.log(`U6-nav: ${results.length - failed}/${results.length} passed`);
process.exitCode = failed ? 1 : 0;
