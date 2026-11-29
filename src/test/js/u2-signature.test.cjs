"use strict";
// U2 · T-40(REQ-212) / T-25(REQ-016) / T-47(REQ-223) / T-24(REQ-015) —— 签名簇
// 契约先行：Java 侧未实现签名，[契约] 用例预期为真红；[夹具] 用例验证夹具本身可用于阶段3。
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const F = require("./u2-fixtures.cjs");

const SERVER = fs.readFileSync(
  path.join(__dirname, "../../main/java/path/tracing/client/PathTracingWebServer.java"), "utf8");
const LOADER = fs.readFileSync(
  path.join(__dirname, "../../main/java/path/tracing/client/RoadDataLoader.java"), "utf8");

const results = [];
function check(id, label, fn) { try { fn(); results.push({ id, label, ok: true }); } catch (e) { results.push({ id, label, ok: false, why: e.message }); } }

const dir = F.makeTempDir("u2-sig-");
try {
  const sigs = F.buildSignatureSet(dir);
  F.writeRegistry(dir, [{ id: sigs.legal.id, signature: F.encodeSignature(sigs.legal) }]);

  // ---- T-40 / REQ-212 签名定义 ----
  check("T-40/REQ-212", "[契约] 存档写入包含 signature 字段", () => {
    assert(/slotObj\.addProperty\(\s*"signature"/.test(SERVER),
      "实际：PathTracingWebServer.java:764-770 写入的存档只有 id/time/editor/name/snapshot，无 signature");
  });

  check("T-40/REQ-212", "[契约] 签名含四要素（时间/创建人/IP/id）且非明文可逆", () => {
    assert(/(Base64|encodeToString)/.test(SERVER) && /(clientIp|remoteAddress|remoteIp)/.test(SERVER),
      "实际：服务端无 Base64 编码与访问 IP 提取，四要素签名不存在");
  });

  check("T-40/REQ-212", "[契约] 缺 id 时拒绝重算签名", () => {
    assert(/signature/i.test(SERVER) && /缺少存档 ID/.test(SERVER),
      "实际：有「缺少存档 ID」分支（:1160 附近），但无签名重算逻辑，缺 id 与签名无关");
  });

  check("T-40/REQ-212", "[夹具] 四态可区分：合法/不匹配/无签/损坏", () => {
    const legal = F.readJson(dir, "SUB_legal.json");
    const mismatch = F.readJson(dir, "SUB_mismatch.json");
    const nosig = F.readJson(dir, "SUB_nosig.json");
    const bad = F.readJson(dir, "SUB_badsig.json");
    assert.equal(F.decodeSignature(legal.signature).id, legal.id, "合法签名应能解出自身 id");
    assert.notEqual(F.decodeSignature(mismatch.signature).id, mismatch.id, "不匹配签名应解出别的 id");
    assert.ok(!("signature" in nosig), "无签名夹具不应含 signature 键");
    assert.ok(!/^[A-Za-z0-9+/=]+$/.test(bad.signature), "损坏签名不应是合法 base64");
  });

  // ---- T-25 / REQ-016 登记表落盘 ----
  check("T-25/REQ-016", "[契约] 存在签名登记表文件（signatures.json）", () => {
    assert(/signatures\.json/.test(SERVER),
      "实际：无 signatures.json 引用，服务端不维护签名登记表");
  });

  check("T-25/REQ-016", "[契约] 登记表读写落盘（重启后仍有效）", () => {
    assert(/signatures\.json/.test(SERVER) && /(Files\.write|Files\.newBufferedWriter|Files\.readString)/.test(SERVER),
      "实际：无登记表的磁盘读写代码");
  });

  check("T-25/REQ-016", "[夹具] 登记表可读且含目标 id", () => {
    const reg = F.readJson(dir, "signatures.json");
    assert.equal(reg.entries[0].id, "SUB_legal");
    assert.equal(F.decodeSignature(reg.entries[0].signature).id, "SUB_legal");
  });

  // ---- T-47 / REQ-223 无签名忽略 ----
  check("T-47/REQ-223", "[契约] 加载器按签名过滤存档", () => {
    assert(/signature/i.test(LOADER),
      "实际：RoadDataLoader 完全不读 signature（:222-251 只按 status/time 过滤）");
  });

  check("T-47/REQ-223", "[契约] 存档列表默认隐藏无签名条目", () => {
    // CB-01：窗口起点必须取方法定义（call site 在更早的路由处，旧写法永远覆盖不到方法体）
    const listStart = SERVER.indexOf("handleSaveSlotsApi(HttpExchange ex)");
    assert.notEqual(listStart, -1, "未找到 handleSaveSlotsApi 方法定义");
    const body = SERVER.slice(listStart, listStart + 6000);
    assert(/signature/i.test(body),
      "实际：列表可见性只看 status，不看签名");
  });

  check("T-47/REQ-223", "[夹具] 无签名夹具确实缺 signature 键", () => {
    assert.ok(!("signature" in F.readJson(dir, "SUB_nosig.json")));
  });

  // ---- T-24 / REQ-015 自动保存带签名 ----
  check("T-24/REQ-015", "[契约] AUTO_ 写入同样带 signature", () => {
    const autoStart = SERVER.indexOf('"AUTO_"');
    const body = SERVER.slice(autoStart, autoStart + 900);
    assert(/signature/i.test(body),
      "实际：:764-770 生成 AUTO_ 存档时不写 signature");
  });

  check("T-24/REQ-015", "[夹具] AUTO 夹具时间最大（用于验证 AUTO 不参与）", () => {
    F.buildSelectionSet(dir);
    const auto = F.readJson(dir, "AUTO_3000.json");
    assert.equal(auto.time, 3000);
  });
} finally {
  F.cleanup(dir);
}

let failed = 0;
for (const r of results) {
  const tag = r.ok === null ? "SKIP" : r.ok ? "PASS" : "FAIL";
  console.log(`${tag}  ${r.id}  ${r.label}${r.ok === false ? "  <- " + r.why : ""}`);
  if (r.ok === false) failed++;
}
console.log(`U2-signature: ${results.length - failed}/${results.length} passed`);
process.exitCode = failed ? 1 : 0;
