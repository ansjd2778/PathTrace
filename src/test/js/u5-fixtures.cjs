"use strict";
// U5 共享夹具：worlds.json / sync-state.json / signatures.json + 可注入时钟 + 桥接桩 + 端口占用桩
// 全部隔离在系统临时目录；不监听任何真实端口。
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const JAVA_ROOT = path.join(__dirname, "../../main/java");

function makeStateDir(prefix) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix || "u5-"));
  fs.mkdirSync(path.join(d, "config", "path-tracing"), { recursive: true });
  return d;
}
function cleanup(d) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) { /* 忽略 */ } }
function cfgPath(dir, name) { return path.join(dir, "config", "path-tracing", name); }

function writeWorlds(dir, entries) {
  const p = cfgPath(dir, "worlds.json");
  fs.writeFileSync(p, JSON.stringify({ version: 1, worlds: entries }, null, 2), "utf8");
  return p;
}
function writeSyncState(dir, obj) {
  const p = cfgPath(dir, "sync-state.json");
  fs.writeFileSync(p, JSON.stringify(obj, null, 2), "utf8");
  return p;
}
function writeSignatures(dir, entries) {
  const p = cfgPath(dir, "signatures.json");
  fs.writeFileSync(p, JSON.stringify({ version: 1, entries }, null, 2), "utf8");
  return p;
}
function readJson(p) { return JSON.parse(fs.readFileSync(p, "utf8")); }

// 可注入时钟：用于 30 秒租约断言（阶段3 用真实实现，本轮验证桩本身）
function fakeClock(startMs) {
  let t = startMs === undefined ? 1700000000000 : startMs;
  return { now: () => t, advance(ms) { t += ms; return t; } };
}

// 回环桥接桩：只记录请求，不监听端口
function bridgeStub() {
  const calls = [];
  return {
    calls,
    handle(method, path, body) { calls.push({ method, path, body }); return { ok: true }; },
    get count() { return calls.length; }
  };
}

// 端口桩：模拟被占用
function portStub(occupied) { return { isAvailable: (port) => !occupied.includes(port), occupied }; }

function readJavaTree() {
  const out = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".java")) out.push("\n/*" + p + "*/\n" + fs.readFileSync(p, "utf8"));
    }
  })(JAVA_ROOT);
  return out.join("");
}

module.exports = { makeStateDir, cleanup, cfgPath, writeWorlds, writeSyncState, writeSignatures, readJson, fakeClock, bridgeStub, portStub, readJavaTree };
