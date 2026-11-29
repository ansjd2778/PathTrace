"use strict";
// U6/U7 共享夹具：E2E 存档目录（合法 + 损坏各一）、manifest 副本、PMCMS 索引副本
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.join(__dirname, "../../..");

function makeE2EDir(prefix) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix || "u6-"));
  const slots = path.join(d, "save_slots");
  fs.mkdirSync(slots, { recursive: true });
  fs.writeFileSync(path.join(slots, "SUB_good.json"), JSON.stringify({
    id: "SUB_good", time: 2000, editor: "ansjd", name: "测试",
    snapshot: { nodes: [{ x: 0, y: 64, z: 0 }, { x: 10, y: 64, z: 0 }], connections: [{ kind: "ROAD", a: 0, b: 1 }] }
  }, null, 2), "utf8");
  fs.writeFileSync(path.join(slots, "SUB_broken.json"), "{ \"id\": \"SUB_broken\", ", "utf8");
  return d;
}
function cleanup(d) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) { /* 忽略 */ } }

function readManifest() {
  const p = path.join(ROOT, "releases/manifest.txt");
  return fs.existsSync(p) ? fs.readFileSync(p, "utf8") : "";
}
function manifestRecords(text) {
  // 一条记录 = 一行主 jar（排除 -sources.jar 行）；标题、分隔线、续行都不算
  return text.replace(/^\uFEFF/, "").split(/\r?\n/)
    .filter((l) => l.includes(".jar") && !l.includes("-sources.jar"));
}
function readPmcmsIntro() {
  const p = path.join(ROOT, "src/main/resources/webroot/PMCMS/简介.txt");
  return fs.existsSync(p) ? fs.readFileSync(p, "utf8") : null;
}

module.exports = { ROOT, makeE2EDir, cleanup, readManifest, manifestRecords, readPmcmsIntro };
