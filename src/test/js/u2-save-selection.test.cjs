"use strict";
// U2 · T-21(REQ-009) / T-23(REQ-014) / T-26(REQ-018) —— 存档选择与校验簇
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const F = require("./u2-fixtures.cjs");

const SERVER = fs.readFileSync(
  path.join(__dirname, "../../main/java/path/tracing/client/PathTracingWebServer.java"), "utf8");
const LOADER = fs.readFileSync(
  path.join(__dirname, "../../main/java/path/tracing/client/RoadDataLoader.java"), "utf8");

function methodBody(src, signature) {
  const start = src.indexOf(signature);
  assert.notEqual(start, -1, "未找到 " + signature);
  const brace = src.indexOf("{", start);
  let depth = 0;
  for (let i = brace; i < src.length; i++) {
    if (src[i] === "{") depth++;
    if (src[i] === "}" && --depth === 0) return src.slice(brace, i + 1);
  }
  throw new Error(signature + " 未闭合");
}

const results = [];
function check(id, label, fn) { try { fn(); results.push({ id, label, ok: true }); } catch (e) { results.push({ id, label, ok: false, why: e.message }); } }

const dir = F.makeTempDir("u2-sel-");
try {
  F.buildSelectionSet(dir);
  F.buildCorruptSet(path.join(dir)); // 与选择集同目录：用于验证整世界失败

  // 快照夹具：含 LAYER_TRANSITION 连接
  F.writeJson(dir, "snapshot_legacy.json", {
    id: "SUB_legacy_snapshot",
    time: 1700000009000,
    snapshot: {
      nodes: [{ x: 0, y: 64, z: 0, elevationLayer: "GROUND" }, { x: 5, y: 52, z: 0, elevationLayer: "UNDERGROUND" }],
      connections: [{ kind: "LAYER_TRANSITION", a: 0, b: 1 }]
    }
  });

  // ---- T-21 / REQ-009 旧 LAYER_TRANSITION 快照必须 400 ----
  check("T-21/REQ-009", "[契约] validateRoadSnapshot 明确拒绝 LAYER_TRANSITION", () => {
    const body = methodBody(SERVER, "private static String validateRoadSnapshot");
    assert(/if\s*\(\s*"LAYER_TRANSITION"\.equals\(kind\)\s*\)\s*return/.test(body),
      "实际：:704-706 把 LAYER_TRANSITION 当作合法跨层连接（transition=true 后继续校验），并未拒绝");
  });

  check("T-21/REQ-009", "[夹具] 旧快照夹具含 LAYER_TRANSITION 连接", () => {
    const snap = F.readJson(dir, "snapshot_legacy.json");
    assert.equal(snap.snapshot.connections[0].kind, "LAYER_TRANSITION");
  });

  // ---- T-23 / REQ-014 只认 SUB_，AUTO_ 不参与 ----
  check("T-23/REQ-014", "[契约] 加载器只采信 SUB_ 前缀存档", () => {
    const body = methodBody(LOADER, "private static void loadFromSaveSlots");
    assert(/startsWith\(\s*"SUB_"\s*\)/.test(body),
      "实际：:226 只过滤 .json 后缀，:232 只看 status，未按 SUB_ 前缀筛选");
  });

  check("T-23/REQ-014", "[契约] AUTO_ 不得参与最新版竞争", () => {
    const body = methodBody(LOADER, "private static void loadFromSaveSlots");
    assert(/AUTO_/.test(body),
      "实际：加载器不识别 AUTO_ 前缀，AUTO_3000（time=3000）会压过 SUB_new（time=2000）");
  });

  check("T-23/REQ-014", "[夹具] 场景成立：AUTO_ 时间最新且两份 SUB_ 不同", () => {
    const auto = F.readJson(dir, "AUTO_3000.json").time;
    const subNew = F.readJson(dir, "SUB_new.json").time;
    const subOld = F.readJson(dir, "SUB_old.json").time;
    assert.ok(auto > subNew && subNew > subOld, `夹具时间关系错误: ${auto}/${subNew}/${subOld}`);
  });

  // ---- T-26 / REQ-018 坏档导致整世界不可用 ----
  check("T-26/REQ-018", "[契约] 坏档不得静默跳过", () => {
    const body = methodBody(LOADER, "private static void loadFromSaveSlots");
    assert(!/读取存档时间失败/.test(body),
      "实际：:240-242 解析失败只 warn 后 continue，坏档被静默跳过，与「整世界不可用」相反");
  });

  check("T-26/REQ-018", "[契约] 坏档应抛出/返回失败", () => {
    const body = methodBody(LOADER, "private static void loadFromSaveSlots");
    assert(/throw new/.test(body),
      "实际：加载入口无任何 throw，坏档被吞掉");
  });

  check("T-26/REQ-018", "[夹具] 损坏 json 确实不可解析", () => {
    let threw = false;
    try { F.readJson(dir, "SUB_broken.json"); } catch (_) { threw = true; }
    assert.ok(threw, "损坏夹具居然可解析");
    assert.equal(F.readJson(dir, "SUB_good.json").id, "SUB_good");
  });
} finally {
  F.cleanup(dir);
}

// CB-04 / 施工单 97：REQ-017 部分失败（清理旧 AUTO_）不得返回 ok=true
check("T-26/REQ-017", "[契约] 清理旧 AUTO_ 失败返回非 ok=true", () => {
  assert(/清理旧自动保存失败/.test(SERVER) && /"ok", false/.test(SERVER),
    "实际：清理失败仍返回 ok=true，违反 REQ-017");
});

// CB-05 / 施工单 98：REQ-044 仅 PENDING 可通过，SUPERSEDED 不可逆
check("T-18/REQ-044", "[契约] 仅 PENDING 可审批（否则 409）", () => {
  assert(/只能审批待审核版本/.test(SERVER) && /sendJson\(ex, 409/.test(SERVER),
    "实际：非 PENDING 版本未被 409 拦下");
});

let failed = 0;
for (const r of results) {
  const tag = r.ok === null ? "SKIP" : r.ok ? "PASS" : "FAIL";
  console.log(`${tag}  ${r.id}  ${r.label}${r.ok === false ? "  <- " + r.why : ""}`);
  if (r.ok === false) failed++;
}
console.log(`U2-save-selection: ${results.length - failed}/${results.length} passed`);
process.exitCode = failed ? 1 : 0;
