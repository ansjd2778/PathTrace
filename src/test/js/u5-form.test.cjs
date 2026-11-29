"use strict";
// U5 · 部署形态簇
// T-75(REQ-035) T-76(REQ-036) T-53(REQ-037) T-77(REQ-038) T-78(REQ-040) T-37(REQ-045) T-43(REQ-214) T-81(REQ-215)
// 无 JVM/游戏环境 → 源码级断言；真实端口监听与跨进程重启留阶段3。
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const F = require("./u5-fixtures.cjs");

const JAVA = F.readJavaTree();
const SERVER = fs.readFileSync(
  path.join(__dirname, "../../main/java/path/tracing/client/PathTracingWebServer.java"), "utf8");
const MOD_JSON = fs.readFileSync(path.join(__dirname, "../../main/resources/fabric.mod.json"), "utf8");

const results = [];
function check(id, label, fn) { try { fn(); results.push({ id, label, ok: true }); } catch (e) { results.push({ id, label, ok: false, why: e.message }); } }

const dir = F.makeStateDir("u5-form-");
try {
  F.writeWorlds(dir, [{ worldId: "w-1", displayName: "兰溪260321" }]);
  F.writeSyncState(dir, { autoSyncPaused: false, pausedAt: 0 });
  F.writeSignatures(dir, [{ id: "SUB_legal", signature: "s" }]);

  // 夹具自检
  check("U5-fixture", "[夹具] 三份状态文件可写可读", () => {
    assert.equal(F.readJson(F.cfgPath(dir, "worlds.json")).worlds[0].displayName, "兰溪260321");
    assert.equal(F.readJson(F.cfgPath(dir, "sync-state.json")).autoSyncPaused, false);
    assert.equal(F.readJson(F.cfgPath(dir, "signatures.json")).entries.length, 1);
  });

  // ---- T-75 / REQ-035 分离式形态开关 ----
  check("T-75/REQ-035", "[契约] 存在分离式形态开关", () => {
    assert(/separateMode|detachedMode|分离式形态/.test(JAVA),
      "实际：全 java 源集无分离式形态开关；D-67/D-68 的两形态未落到代码");
  });

  // ---- T-76 / REQ-036 地址取自当前连接 ----
  check("T-76/REQ-036", "[契约] 读取客户端当前连接的服务器地址", () => {
    assert(/getCurrentServer|serverData\.ip|currentServer/.test(JAVA),
      "实际：全 java 源集无 getCurrentServer/ServerData 使用，服务器地址无处可取");
  });

  // ---- T-53 / REQ-037 服务端形态可加载 + /api/player 返回服务端玩家位置 ----
  check("T-53/REQ-037", "[契约] HTTP 服务类可脱离客户端单例（不标 @Environment(CLIENT)）", () => {
    assert(!/@Environment\(EnvType\.CLIENT\)/.test(SERVER),
      "实际：PathTracingWebServer.java:39 仍标 @Environment(EnvType.CLIENT)，服务端形态不会加载");
  });

  check("T-53/REQ-037", "[契约] /api/player 使用服务端玩家位置", () => {
    assert(/ServerPlayer|getPlayerList/.test(SERVER),
      "实际：:944 仍用 Minecraft.getInstance() 取本地玩家，服务端无此来源");
  });

  // ---- T-77 / REQ-038 纯客户端不提供页面 ----
  check("T-77/REQ-038", "[契约] 页面服务按运行时角色开关", () => {
    assert(/getEnvironmentType|DedicatedServer|isDedicated/.test(SERVER),
      "实际：:1313-1351 无条件提供静态页面，未按运行时角色关闭（纯客户端仍会起页面服务）");
  });

  // ---- T-78 / REQ-040 桥接端口 38472 ----
  check("T-78/REQ-040", "[契约] 桥接端口常量为 38472", () => {
    assert(/38472/.test(JAVA), "实际：全 java 源集无 38472，客户端回环桥接不存在");
  });

  // ---- T-37 / REQ-045 端口值 38471 ----
  check("T-37/REQ-045", "[契约] 编辑器端口常量为 38471", () => {
    assert(/38471/.test(JAVA), "实际：:52 仍为 currentPort = 8787，全仓无 38471");
  });

  // ---- T-43 / REQ-214 占用即失败、禁止顺延 ----
  check("T-43/REQ-214", "[契约] 不存在端口顺延（port + attempt 递增）", () => {
    assert(!/port\s*\+\s*attempt|tryPort/.test(SERVER),
      "实际：:87-110 用 maxAttempts=10 且 tryPort = port + attempt 递增重试，:119 还会输出「已切换到端口 N」，与「占用即失败、禁止顺延」相反；原断言因循环变量名不同而假绿，已收紧");
  });

  // ---- T-81 / REQ-215 一份 jar 双形态 ----
  check("T-81/REQ-215", "[契约] fabric.mod.json 声明双入口且 environment=*", () => {
    assert(/"environment"\s*:\s*"\*"/.test(MOD_JSON), "实际：缺 environment:*");
    assert(/"main"\s*:\s*\[/.test(MOD_JSON) && /"client"\s*:\s*\[/.test(MOD_JSON),
      "实际：缺 main/client 双入口点");
  });

  check("T-81/REQ-215", "[契约] 存在运行时角色分支", () => {
    assert(/getEnvironmentType|EnvType\.SERVER/.test(JAVA),
      "实际：全 java 源集无运行时角色判定，形态靠「类被标 CLIENT 所以不加载」被动区分");
  });
} finally {
  F.cleanup(dir);
}

let failed = 0;
for (const r of results) {
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.id}  ${r.label}${r.ok ? "" : "  <- " + r.why}`);
  if (!r.ok) failed++;
}
console.log(`U5-form: ${results.length - failed}/${results.length} passed`);
process.exitCode = failed ? 1 : 0;
