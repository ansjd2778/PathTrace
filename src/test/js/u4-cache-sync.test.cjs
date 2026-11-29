"use strict";
// U4 · T-65(REQ-032) / T-66(REQ-033) / T-67(REQ-034) / T-68(REQ-201) / T-69(REQ-207)
// 缓存与同步协议簇。无 JVM/游戏环境 → 源码级断言；网络与定时器行为留阶段3。
// 断言已收紧：避免 synchronized→sync、cached→cache、任意"重试"等假绿。
const path = require("node:path");
const fs = require("node:fs");
const assert = require("node:assert/strict");
const F = require("./u4-fixtures.cjs");

const JAVA = F.readJavaTree();
const CLIENT = fs.readFileSync(
  path.join(__dirname, "../../main/java/path/tracing/client/PathTracingClient.java"), "utf8");

const results = [];
function check(id, label, fn) { try { fn(); results.push({ id, label, ok: true }); } catch (e) { results.push({ id, label, ok: false, why: e.message }); } }

const dir = F.makeWorkDir("u4-cache-");
try {
  const { a, b } = F.twoContents();
  const cached = F.writeCache(dir, a);
  const tmp = F.writeTmp(dir, b);

  // ---- T-65 / REQ-032 以内容 SHA-256 判定是否相同 ----
  check("T-65/REQ-032", "[契约] 存在 SHA-256 计算", () => {
    assert(/MessageDigest|SHA-256|sha256/.test(JAVA),
      "实际：全 java 源集无 MessageDigest/sha256（唯一与 .tmp 相关的是 HudVisibilitySettings.java:57 的原子写）");
  });

  check("T-65/REQ-032", "[契约] 哈希相同则跳过下载（同一代码块内共现）", () => {
    assert(/sha256[\s\S]{0,300}(跳过|skip)/i.test(JAVA),
      "实际：无哈希计算，也没有「哈希相同→跳过」的分支共现");
  });

  check("T-65/REQ-032", "[夹具] 两版哈希不同、同内容哈希稳定", () => {
    assert.notEqual(F.sha256(a), F.sha256(b), "两版内容哈希应不同");
    assert.equal(F.sha256(a), F.sha256(a), "同内容哈希应稳定");
    assert.equal(cached.sha, F.sha256(a));
  });

  // ---- T-66 / REQ-033 校验失败重试 1 次 ----
  check("T-66/REQ-033", "[契约] 存在「重试上限 = 1」的常量或字段", () => {
    assert(/retry(Limit|Count|Attempts)?\s*[:=]\s*1\b/i.test(JAVA),
      "实际：无重试上限常量；原断言只因全仓存在无关的「重试」字样而假绿，已收紧为常量形式");
  });

  check("T-66/REQ-033", "[夹具] 断网桩：首轮失败、次轮成功", () => {
    const stub = F.offlineStub(1);
    let firstThrew = false;
    try { stub.fetch(); } catch (_) { firstThrew = true; }
    assert.ok(firstThrew, "首轮应失败");
    const r = stub.fetch();
    assert.equal(stub.failures, 1, "应恰好失败 1 次");
    assert.equal(r.ok, true, "第二次应成功");
  });

  // ---- T-67 / REQ-034 删旧失败静默 + 下轮补清理 ----
  check("T-67/REQ-034", "[契约] 存在遗留临时文件的清理入口", () => {
    assert(/cleanup(Stale|Temp|Leftover)|清理遗留/i.test(JAVA),
      "实际：无「同步前清理遗留 .tmp/.old」的入口；原断言被无关 .tmp 命中而假绿，已收紧为清理函数语义");
  });

  check("T-67/REQ-034", "[夹具] 遗留 .tmp 可被识别且不覆盖已生效缓存", () => {
    assert.ok(F.fileExists(tmp.path) && F.fileExists(cached.path));
    assert.equal(fs.readFileSync(cached.path, "utf8"), a, "已生效缓存不得被 .tmp 覆盖");
    assert.equal(fs.readFileSync(tmp.path, "utf8"), b, ".tmp 应保持独立");
  });

  // ---- T-68 / REQ-201 每 5 分钟自动同步 ----
  check("T-68/REQ-201", "[契约] 存在 5 分钟周期常量", () => {
    assert(/5\s*\*\s*60|300000|ofMinutes\(\s*5\s*\)/.test(JAVA),
      `实际：全 java 源集无 5 分钟周期常量；PathTracingClient 仅一次性自启（共 ${CLIENT.split("\n").length} 行，无定时器）`);
  });

  check("T-68/REQ-201", "[契约] 使用后台调度器而非一次性调用", () => {
    assert(/scheduleAtFixedRate|scheduleWithFixedDelay|new Timer\b/.test(JAVA),
      "实际：无任何周期调度（ScheduledExecutor/Timer）");
  });

  check("T-68/REQ-201", "[契约] 客户端初始化内存在网络拉取", () => {
    assert(/(fetch|HttpClient|download)/i.test(CLIENT),
      "实际：PathTracingClient 初始化内无任何网络拉取；原断言被 RoadDataLoader.refresh 命中而假绿，已收紧到客户端入口");
  });

  // ---- T-69 / REQ-207 缓存优先 + tmp 换入 ----
  check("T-69/REQ-207", "[契约] 存在缓存目录概念", () => {
    assert(/cacheDir|["']cache["']/.test(JAVA),
      "实际：无 cache 目录路径；原断言被 RoadDataLoader 的 cached 字段命中而假绿，已收紧为目录路径");
  });

  check("T-69/REQ-207", "[契约] 下载后换入缓存的专用入口", () => {
    assert(/downloadCache|syncCache|swapCache|replaceCache/i.test(JAVA),
      "实际：无下载换入入口；原断言被 synchronized 中的 sync 命中而假绿，已收紧为方法名语义");
  });

  check("T-69/REQ-207", "[夹具] 缓存目录结构可用于换入", () => {
    assert.ok(F.fileExists(path.join(dir, "cache")), "cache 目录应存在");
    assert.ok(F.fileExists(cached.path), "缓存文件应存在");
  });
} finally {
  F.cleanup(dir);
}

let failed = 0;
for (const r of results) {
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.id}  ${r.label}${r.ok ? "" : "  <- " + r.why}`);
  if (!r.ok) failed++;
}
console.log(`U4-cache-sync: ${results.length - failed}/${results.length} passed`);
process.exitCode = failed ? 1 : 0;
