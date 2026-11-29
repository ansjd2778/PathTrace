"use strict";
// U4 共享夹具：缓存目录 / 临时下载文件 / 两版内容 / 断网桩。全部隔离在系统临时目录。
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");

const JAVA_ROOT = path.join(__dirname, "../../main/java");

function makeWorkDir(prefix) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix || "u4-"));
  fs.mkdirSync(path.join(d, "cache"), { recursive: true });
  return d;
}
function cleanup(d) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) { /* 忽略 */ } }
function sha256(text) { return crypto.createHash("sha256").update(text, "utf8").digest("hex"); }

// 缓存文件（已生效）与临时下载文件（未生效）
function writeCache(dir, content) {
  const p = path.join(dir, "cache", "map.json");
  fs.writeFileSync(p, content, "utf8");
  return { path: p, sha: sha256(content) };
}
function writeTmp(dir, content) {
  const p = path.join(dir, "cache", "map.json.tmp");
  fs.writeFileSync(p, content, "utf8");
  return { path: p, sha: sha256(content) };
}
function fileExists(p) { return fs.existsSync(p); }

// 两版内容：只差一个节点数，哈希必然不同
function twoContents() {
  const a = JSON.stringify({ nodes: [{ x: 0, y: 64, z: 0 }], name: "A" });
  const b = JSON.stringify({ nodes: [{ x: 0, y: 64, z: 0 }, { x: 10, y: 64, z: 0 }], name: "B" });
  return { a, b };
}

// 断网桩（同步，避免与同步 check 混用产生未捕获 rejection）：前 failTimes 次抛 ECONNREFUSED
function offlineStub(failTimes) {
  let attempts = 0, failures = 0;
  return {
    get attempts() { return attempts; },
    get failures() { return failures; },
    fetch() {
      attempts++;
      if (failures < failTimes) { failures++; const e = new Error("ECONNREFUSED"); e.code = "ECONNREFUSED"; throw e; }
      return { ok: true, body: "{}", sha: sha256("{}") };
    }
  };
}

// 全 java 源集（用于"全仓是否存在某机制"的断言）
function readJavaTree() {
  const out = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".java")) out.push(`\n/*${p}*/\n` + fs.readFileSync(p, "utf8"));
    }
  })(JAVA_ROOT);
  return out.join("");
}

module.exports = { makeWorkDir, cleanup, sha256, writeCache, writeTmp, fileExists, twoContents, offlineStub, readJavaTree };
