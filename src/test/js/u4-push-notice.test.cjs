"use strict";
// U4 · T-70(REQ-213) / T-71(REQ-218) / T-72(REQ-224) / T-73(REQ-225) / T-74(REQ-226)
// 推送与提示簇。源码级断言；包通道与 20 秒计时行为留阶段3。
// 断言已收紧：避免 20000、PacketByteBuf 等无关命中造成假绿。
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const F = require("./u4-fixtures.cjs");

const JAVA = F.readJavaTree();
const HUD = fs.readFileSync(
  path.join(__dirname, "../../main/java/path/tracing/client/NavHudRenderer.java"), "utf8");

const results = [];
function check(id, label, fn) { try { fn(); results.push({ id, label, ok: true }); } catch (e) { results.push({ id, label, ok: false, why: e.message }); } }

// ---- T-70 / REQ-213 同步失败提示 ----
check("T-70/REQ-213", "[契约] HUD 存在「同步失败」文案", () => {
  assert(/同步失败/.test(JAVA),
    "实际：全 java 源集无「同步失败」文案（HUD 现有提示只有转向/隧道/收费站）");
});

check("T-70/REQ-213", "[契约] 20 秒时长与同步失败提示共现", () => {
  assert(/同步失败[\s\S]{0,400}(20\s*\*\s*1000|20000)|(20\s*\*\s*1000|20000)[\s\S]{0,400}同步失败/.test(HUD + JAVA),
    "实际：无「同步失败 + 20 秒」共现；原断言只因全仓存在 20000 而假绿，已收紧为共现");
});

// ---- T-71 / REQ-218 内容变化才下发 ----
check("T-71/REQ-218", "[契约] 路线下发前做内容变化检测", () => {
  assert(/(previousRoute|lastRoute|routeSignature|routeHash|sameRoute)/i.test(JAVA),
    "实际：全 java 源集无路线比对/签名；NavRouteData.setRoute 无条件接受（:142-159）");
});

// ---- T-72 / REQ-224 手动推送写生效指针 ----
check("T-72/REQ-224", "[契约] 存在生效指针文件", () => {
  assert(/current\.json|active\.json|pointer/i.test(JAVA),
    "实际：无指针文件；:764-770 推送写 AUTO_<ms>.json 并删除旧 AUTO_（与「只写指针」相反）");
});

// ---- T-73 / REQ-225 路线走网络包 ----
check("T-73/REQ-225", "[契约] 存在路线专用网络包类型", () => {
  assert(/(Route|Nav)[A-Za-z]*Payload|RoutePacket/.test(JAVA),
    "实际：无路线专用包类型；/api/nav/route 仍直改内存（:534）。原断言被无关 PacketByteBuf 命中而假绿，已收紧为路线专用包");
});

// ---- T-74 / REQ-226 自动同步可暂停 ----
check("T-74/REQ-226", "[契约] 存在自动同步暂停状态", () => {
  assert(/autoSync|syncPaused|暂停同步|resumeSync/i.test(JAVA),
    "实际：全 java 源集无暂停/恢复自动同步的状态字段");
});

// CB-06 / 施工单 99：REQ-225 行为级断言降级为源码级（无 HTTP 级夹具，不假装做了）
check("T-73/REQ-225", "[契约] 未绑定会话不下发路线", () => {
  assert(/未绑定会话，不下发导航路线/.test(JAVA)
    || /DetachedMode\.isBound\(\)/.test(JAVA),
    "实际：/api/nav/route 未接绑定判定");
});

check("T-73/REQ-225", "[契约] 发送方做内容未变节流", () => {
  assert(/sendRoutePacket/.test(JAVA) && /routeUnchanged\(nodesJson\)/.test(JAVA),
    "实际：发送方未做 routeUnchanged 节流");
});

let failed = 0;
for (const r of results) {
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.id}  ${r.label}${r.ok ? "" : "  <- " + r.why}`);
  if (!r.ok) failed++;
}
console.log(`U4-push-notice: ${results.length - failed}/${results.length} passed`);
process.exitCode = failed ? 1 : 0;
