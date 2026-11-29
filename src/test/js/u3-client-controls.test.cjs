"use strict";
// U3 · T-28(REQ-021) / T-54(REQ-023) / T-55(REQ-024) —— 客户端外壳与控制面
// 全部为源码级断言：仓库无 jsdom/浏览器环境，DOM 行为验证留待阶段3。
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const W = path.join(__dirname, "../../main/resources/webroot");
const EDITOR_JS = fs.readFileSync(path.join(W, "path-editor.js"), "utf8");
const EDITOR_HTML = fs.readFileSync(path.join(W, "path-editor.html"), "utf8");
const NAV_HTML = fs.readFileSync(path.join(W, "map-navigation.html"), "utf8");
const KEYS = fs.readFileSync(
  path.join(__dirname, "../../main/java/path/tracing/client/ModKeyBindings.java"), "utf8");
const CMDS = fs.readFileSync(
  path.join(__dirname, "../../main/java/path/tracing/ModCommands.java"), "utf8");

const results = [];
function check(id, label, fn) { try { fn(); results.push({ id, label, ok: true }); } catch (e) { results.push({ id, label, ok: false, why: e.message }); } }

// CB-02：REQ-021 允许源码注释保留示例地址，故计数前剔除注释。
// 注意只剔除「行首/空白后的 //」，不能碰字符串里的 "://"。
function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/[^\n]*/g, "$1");
}

// CB-09：模块图与页面资源的相对引用必须全部可达（from/import、<script src>、<link href>）。
// 起因：pmcms-demo.js 改名 nav-geometry.js 后，path-editor.js 的 import 未同步，
// 浏览器只在运行时报「path-editor.js 加载失败」，源码级断言拦不住。
check("T-28/REQ-021", "[契约] 前端相对引用全部可达", () => {
  const files = fs.readdirSync(W).filter(f => f.endsWith(".js") || f.endsWith(".html"));
  const missing = [];
  const patterns = [
    /(?:from|import)\s+["'](\.\.?\/[^"']+?)(?:\?[^"']*)?["']/g,
    /<(?:script|link)[^>]*?(?:src|href)\s*=\s*["'](\.\.?\/[^"']+?)(?:\?[^"']*)?["']/gi
  ];
  for (const f of files) {
    const lines = fs.readFileSync(path.join(W, f), "utf8").split("\n");
    lines.forEach((line, i) => {
      for (const re of patterns) {
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(line)) !== null) {
          const rel = m[1].replace(/^\.\//, "");
          if (!fs.existsSync(path.join(W, rel))) missing.push(`${f}:${i + 1} -> ${m[1]}`);
        }
      }
    });
  }
  assert.equal(missing.length, 0, `悬空引用（目标文件不存在）: ${missing.join(", ")}`);
});

// CB-10：/api/health 必须暴露前端引用图状态，且启动时确实执行过自检
check("T-28/REQ-021", "[契约] /api/health 暴露 frontendGraphOk", () => {
  const serverSrc = fs.readFileSync(
    path.join(__dirname, "../../main/java/path/tracing/client/PathTracingWebServer.java"), "utf8");
  assert(/frontendGraphOk/.test(serverSrc), "实际：/api/health 未暴露前端引用图状态");
  assert(/checkWebAssets\(\)/.test(serverSrc), "实际：启动流程未调用前端自检");
});

// CB-11：生效存档端点存在，且 SaveSync 拉取链路真的指向它
check("T-68/REQ-201", "[契约] 生效存档端点与同步拉取链路", () => {
  const serverSrc = fs.readFileSync(
    path.join(__dirname, "../../main/java/path/tracing/client/PathTracingWebServer.java"), "utf8");
  const syncSrc = fs.readFileSync(
    path.join(__dirname, "../../main/java/path/tracing/client/SaveSync.java"), "utf8");
  assert.ok(serverSrc.includes("/api/saves/current"), "缺少 /api/saves/current 端点");
  assert.ok(/worldId/.test(serverSrc) && /routeVersion/.test(serverSrc), "端点未返回 worldId/routeVersion");
  assert.ok(syncSrc.includes('"/api/saves/current"'), "SaveSync 未拉取该端点");
  assert.ok(/writePointer/.test(syncSrc), "生效指针写入入口缺失");
});

// CB-12：元信息弹窗只读、核心信息弹窗是唯一编辑入口（8 项控件）
check("T-60/REQ-217", "[契约] 元信息只读、核心信息可编辑", () => {
  assert.ok(/meta-popover readonly/.test(EDITOR_HTML), "元信息弹窗未标记只读");
  assert.ok(/id="coreInfoSave"/.test(EDITOR_HTML), "核心信息弹窗缺少保存按钮");
  for (const id of ["ciRoadType", "ciName", "ciLevel", "ciLanes", "ciSpeed", "ciDirection", "ciLabelFont"]) {
    assert.ok(new RegExp('id="' + id + '"').test(EDITOR_JS), "核心信息弹窗缺少编辑控件 " + id);
  }
  // 方案 A：闭环是几何推导值，不得提供编辑控件
  assert.ok(!/id="ciClosed"/.test(EDITOR_JS), "是否闭环必须只读，不能有编辑控件");
  assert.ok(/function saveCoreInfo/.test(EDITOR_JS), "保存按钮未绑定处理逻辑");
});

// ---- T-28 / REQ-021 前端基址改为同源相对路径 ----
check("T-28/REQ-021", "[契约] path-editor.js 无 127.0.0.1 硬编码", () => {
  const n = (stripComments(EDITOR_JS).match(/127\.0\.0\.1/g) || []).length;
  assert.equal(n, 0, `实际：path-editor.js 仍有 ${n} 处 127.0.0.1（:2897 返回硬编码基址，:2985-2986 提示文案内嵌地址）`);
});

check("T-28/REQ-021", "[契约] path-editor.js 无 8787 端口硬编码", () => {
  const n = (stripComments(EDITOR_JS).match(/8787/g) || []).length;
  assert.equal(n, 0, `实际：path-editor.js 仍有 ${n} 处 8787`);
});

check("T-28/REQ-021", "[契约] map-navigation.html 无 127.0.0.1 硬编码", () => {
  const n = (stripComments(NAV_HTML).match(/127\.0\.0\.1/g) || []).length;
  assert.equal(n, 0, `实际：map-navigation.html 仍有 ${n} 处 127.0.0.1`);
});

check("T-28/REQ-021", "[契约] path-editor.html 无 8787 端口硬编码", () => {
  const n = (stripComments(EDITOR_HTML).match(/8787|127\.0\.0\.1/g) || []).length;
  assert.equal(n, 0, `实际：path-editor.html 仍有 ${n} 处硬编码地址`);
});

// ---- T-54 / REQ-023 GUI 打开时不响应模组按键 ----
check("T-54/REQ-023", "[契约] 按键处理在 GUI 打开时早退", () => {
  assert(/client\.screen\s*!=\s*null/.test(KEYS),
    "实际：ModKeyBindings 无 client.screen 判定");
});

check("T-54/REQ-023", "[契约] 早退位于按键处理入口（与 player==null 同处）", () => {
  assert(/client\.player\s*==\s*null\s*\|\|\s*client\.screen\s*!=\s*null/.test(KEYS),
    "实际：:88 未同时判定 player 与 screen");
});

// ---- T-55 / REQ-024 删除 7 条客户端命令 ----
check("T-55/REQ-024", "[契约] 客户端命令注册数为 0", () => {
  const n = (CMDS.match(/ClientCommandManager\.literal\(/g) || []).length;
  assert.equal(n, 0, `实际：ModCommands 仍注册 ${n} 个字面量命令（:25 pathexport、:30 pathimport、:35 pathweb 及其子命令）`);
});

check("T-55/REQ-024", "[契约] 不含已废弃命令名", () => {
  const hits = ["pathexport", "pathimport", "pathweb"].filter((c) => CMDS.includes(`"${c}"`));
  assert.equal(hits.length, 0, `实际：仍存在命令 ${hits.join("/")}`);
});

let failed = 0;
for (const r of results) {
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.id}  ${r.label}${r.ok ? "" : "  <- " + r.why}`);
  if (!r.ok) failed++;
}
console.log(`U3-client-controls: ${results.length - failed}/${results.length} passed`);
process.exitCode = failed ? 1 : 0;
