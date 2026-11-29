"use strict";
// U2 共享夹具：全部落在系统临时目录，禁止触碰 config/path-tracing/save_slots
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

function makeTempDir(prefix) { return fs.mkdtempSync(path.join(os.tmpdir(), prefix || "u2-")); }
function cleanup(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* 清理失败不阻断 */ } }
function writeRaw(dir, name, text) { const p = path.join(dir, name); fs.writeFileSync(p, text, "utf8"); return p; }
function writeJson(dir, name, obj) { return writeRaw(dir, name, JSON.stringify(obj, null, 2)); }
function readJson(dir, name) { return JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")); }

// 非明文可逆编码：base64(time|creator|ip|id)，对应 REQ-212 的四要素
function encodeSignature(f) {
  return Buffer.from([f.time, f.creator, f.ip, f.id].join("|"), "utf8").toString("base64");
}
function decodeSignature(sig) {
  const parts = Buffer.from(sig, "base64").toString("utf8").split("|");
  return { time: Number(parts[0]), creator: parts[1], ip: parts[2], id: parts[3] };
}
function snapshot(extra) {
  return Object.assign({
    nodes: [{ x: 0, y: 64, z: 0 }, { x: 10, y: 64, z: 0 }],
    connections: [{ kind: "ROAD", a: 0, b: 1 }]
  }, extra || {});
}
function saveObj(o) {
  const base = {
    id: o.id, time: o.time, editor: o.editor || "ansjd",
    name: o.name || "测试道路", snapshot: o.snapshot || snapshot()
  };
  if (o.status !== undefined) base.status = o.status;
  if (o.signature !== undefined) base.signature = o.signature;
  return base;
}

// 签名四态：合法 / 与 id 不匹配 / 无签名字段 / 签名格式损坏
function buildSignatureSet(dir) {
  const legal = { id: "SUB_legal", time: 1700000000000, creator: "ansjd", ip: "127.0.0.1" };
  const mismatch = { id: "SUB_mismatch", time: 1700000001000, creator: "ansjd", ip: "127.0.0.1" };
  writeJson(dir, "SUB_legal.json", saveObj({ id: legal.id, time: legal.time, signature: encodeSignature(legal) }));
  writeJson(dir, "SUB_mismatch.json",
    saveObj({ id: mismatch.id, time: mismatch.time, signature: encodeSignature({ ...mismatch, id: "SUB_other" }) }));
  writeJson(dir, "SUB_nosig.json", saveObj({ id: "SUB_nosig", time: 1700000002000 }));
  writeJson(dir, "SUB_badsig.json", saveObj({ id: "SUB_badsig", time: 1700000003000, signature: "%%%not-base64%%%" }));
  return { legal, mismatch };
}

// 两份 SUB_ 时间不同 + 一份 AUTO_ 时间最新（验证 AUTO_ 不参与）
function buildSelectionSet(dir) {
  writeJson(dir, "SUB_old.json", saveObj({ id: "SUB_old", time: 1000 }));
  writeJson(dir, "SUB_new.json", saveObj({ id: "SUB_new", time: 2000 }));
  writeJson(dir, "AUTO_3000.json", saveObj({ id: "AUTO_3000", time: 3000, name: "自动保存" }));
}

// 只坏一份，用于验证"整世界不可用"
function buildCorruptSet(dir) {
  writeJson(dir, "SUB_good.json", saveObj({ id: "SUB_good", time: 1000 }));
  writeRaw(dir, "SUB_broken.json", "{ \"id\": \"SUB_broken\", \"time\": 2000, ");
}

function writeRegistry(dir, entries) {
  return writeJson(dir, "signatures.json", { version: 1, entries });
}

// 流长度桩：只回报字节数，不分配内存（不真写 16 MiB）
function stubStream(totalBytes) {
  let sent = 0;
  return {
    get total() { return totalBytes; },
    get sent() { return sent; },
    read(max) { const n = Math.max(0, Math.min(max, totalBytes - sent)); sent += n; return n; }
  };
}

module.exports = {
  makeTempDir, cleanup, writeRaw, writeJson, readJson,
  encodeSignature, decodeSignature, snapshot, saveObj,
  buildSignatureSet, buildSelectionSet, buildCorruptSet, writeRegistry, stubStream
};
