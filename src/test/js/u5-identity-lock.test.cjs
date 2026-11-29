"use strict";
// U5 · 身份/锁/兜底簇
// T-80(REQ-208) T-82(REQ-219) T-83(REQ-206) T-84(REQ-228) T-79(REQ-042)
// 源码级断言；心跳租约与真实端口监听留阶段3。
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const F = require("./u5-fixtures.cjs");

const JAVA = F.readJavaTree();
const HUD = fs.readFileSync(
  path.join(__dirname, "../../main/java/path/tracing/client/NavHudRenderer.java"), "utf8");

const results = [];
function check(id, label, fn) { try { fn(); results.push({ id, label, ok: true }); } catch (e) { results.push({ id, label, ok: false, why: e.message }); } }

// 夹具自检：时钟与桥接桩
check("U5-fixture", "[夹具] 可注入时钟与桥接桩可用", () => {
  const clock = F.fakeClock();
  const t0 = clock.now();
  clock.advance(30000);
  assert.equal(clock.now() - t0, 30000, "时钟推进 30 秒应准确");
  const bridge = F.bridgeStub();
  assert.equal(bridge.handle("POST", "/bind", { code: "123456" }).ok, true);
  assert.equal(bridge.count, 1, "桥接桩应记录 1 次请求");
  assert.equal(F.portStub([38471]).isAvailable(38471), false, "端口桩应报告被占用");
  assert.equal(F.portStub([38471]).isAvailable(38472), true);
});

// ---- T-80 / REQ-208 一次性绑定码 + 回环桥接 + 心跳 ----
check("T-80/REQ-208", "[契约] 存在一次性绑定码机制", () => {
  assert(/bindCode|bindingCode|绑定码/.test(JAVA),
    "实际：全 java 源集无绑定码（6 位/120 秒/一次性）实现，论坛身份与玩家无绑定");
});

check("T-80/REQ-208", "[契约] 存在桥接登记端点", () => {
  assert(/["']\/bind["']|\/bridge\//.test(JAVA),
    "实际：无 /bind 或 /bridge 端点，客户端桥接不存在");
});

// ---- T-82 / REQ-219 编辑锁 + 30 秒租约 ----
check("T-82/REQ-219", "[契约] 存在编辑锁与心跳租约", () => {
  assert(/editLock|lockOwner|heartbeat|心跳/.test(JAVA),
    "实际：全 java 源集无编辑锁/心跳，多人可同时编辑同一世界");
});

// ---- T-83 / REQ-206 只读旁观 ----
check("T-83/REQ-206", "[契约] 存在只读旁观态与占用者提示", () => {
  assert(/readOnlyMode|spectatorMode|只读旁观|当前由/.test(JAVA),
    "实际：全 java 源集无只读旁观态（「只读」仅出现在 NavRouteData.java:47、RoadDataLoader.java:145 两处无关注释）；原断言被这两处命中而假绿，已收紧为模式语义");
});

// ---- T-84 / REQ-228 HUD 兜底显示绑定码 ----
check("T-84/REQ-228", "[契约] HUD 可显示绑定码", () => {
  assert(/绑定码|bindCode/i.test(HUD),
    "实际：NavHudRenderer 无绑定码显示（浏览器拦截时无兜底）");
});

// ---- T-79 / REQ-042 单机与分离式共用同一同步链 ----
check("T-79/REQ-042", "[契约] 存在统一的同步链入口", () => {
  assert(/syncNow|syncOnce|downloadCache|runSync/.test(JAVA),
    "实际：全 java 源集无统一同步链入口，单机与分离式无从「同链」");
});

let failed = 0;
for (const r of results) {
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.id}  ${r.label}${r.ok ? "" : "  <- " + r.why}`);
  if (!r.ok) failed++;
}
console.log(`U5-identity-lock: ${results.length - failed}/${results.length} passed`);
process.exitCode = failed ? 1 : 0;
