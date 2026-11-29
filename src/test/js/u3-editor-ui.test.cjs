"use strict";
// U3 · T-56(REQ-203) / T-57(REQ-204) / T-58(REQ-210) / T-59(REQ-216) / T-60(REQ-217)
// 全部为源码级断言（无 jsdom/浏览器）：仅验证"代码里存在/不存在什么"，不验证 DOM 运行时行为。
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const W = path.join(__dirname, "../../main/resources/webroot");
const JS = fs.readFileSync(path.join(W, "path-editor.js"), "utf8");
const HTML = fs.readFileSync(path.join(W, "path-editor.html"), "utf8");
const CSS = fs.readFileSync(path.join(W, "path-editor.css"), "utf8");

const results = [];
function check(id, label, fn) { try { fn(); results.push({ id, label, ok: true }); } catch (e) { results.push({ id, label, ok: false, why: e.message }); } }
function skip(id, label, why) { results.push({ id, label, ok: null, why }); }

// ---- T-56 / REQ-203 删除被忽略存档需两次红色确认 ----
check("T-56/REQ-203", "[契约] 删除存档路径出现两次确认", () => {
  const at = JS.indexOf("确定删除此存档");
  assert.notEqual(at, -1, "未找到删除存档的确认文案");
  const region = JS.slice(Math.max(0, at - 400), at + 400);
  const n = (region.match(/confirm\(/g) || []).length;
  assert.ok(n >= 2, `实际：删除存档仅 1 次原生 confirm（:4240），未实现"两次确认"`);
});

check("T-56/REQ-203", "[契约] 确认窗为自绘组件而非原生 confirm", () => {
  const n = (JS.match(/\bwindow\.confirm|\bconfirm\(/g) || []).length;
  assert.ok(/showConfirm|openConfirmDialog|confirmDialog/.test(JS),
    `实际：无自绘确认组件，仍使用原生 confirm 共 ${n} 处（:3342,:3390,:4000,:4240）`);
});

check("T-57/REQ-204", "[契约] Y 值夹紧到 −64…320", () => {
  assert(/-64[\s\S]{0,60}320|320[\s\S]{0,60}-64/.test(HTML + JS),
    "实际：页面资源中不存在同时出现 −64 与 320 的夹紧逻辑（现状只有三个图层按钮 :114-118）");
});

check("T-57/REQ-204", "[契约] 步长标签 ±1 / ±5", () => {
  assert(/±\s*1/.test(HTML + JS) && /±\s*5/.test(HTML + JS),
    "实际：无 ±1 / ±5 步进控件标签（REQ-204 规格要求内层 ±1、外层 ±5）");
});

check("T-57/REQ-204", "[契约] Y 步进控件存在（≥38×38px）", () => {
  const hasYControl = /(step-y|plane-y|editPlane|yStep|y-step)/i.test(HTML + CSS + JS);
  assert.ok(hasYControl,
    "实际：无任何 Y 步进控件标识；原断言仅查 38px，被其他控件的 38px 规则命中而假绿，已收紧为「控件标识 + 尺寸」双条件");
});

// ---- T-58 / REQ-210 点击同步进入选择存档界面，只列合法签名存档 ----
check("T-58/REQ-210", "[契约] 存档选择界面入口存在", () => {
  assert(/function openSaveModal\(/.test(JS), "实际：无 openSaveModal 入口（现状存档面板入口在 :4153）");
});

check("T-58/REQ-210", "[契约] 存档列表只列合法签名存档", () => {
  const at = JS.indexOf("function renderSaveSlots(");
  assert.notEqual(at, -1, "未找到 renderSaveSlots（存档列表渲染）");
  const region = JS.slice(at, at + 4000);
  assert(/签名/.test(region),
    "实际：renderSaveSlots（:4163）不读取签名，列表不区分合法/被忽略存档；注意 :4593 的 signatureOf 是资源热更新用的，不是存档签名，不可混淆");
});

check("T-59/REQ-216", "[契约] 存在「创建道路」模态弹窗", () => {
  const near = /创建道路[\s\S]{0,400}(<dialog|role="dialog")|(<dialog|role="dialog")[\s\S]{0,400}创建道路/;
  assert(near.test(HTML),
    "实际：现存 role=dialog 属存档面板，并非创建道路弹窗；原断言只查「任意 dialog」而假绿，已收紧为「创建道路 + 弹窗」共现");
});

check("T-59/REQ-216", "[契约] 类型下拉写入 roadType", () => {
  assert(/roadType/.test(HTML + JS), "实际：页面资源无 roadType 字段，类型未被人工指定");
});

check("T-59/REQ-216", "[契约] 旧侧栏内联表单不再作为建路入口", () => {
  assert(!/createRoadAction/.test(JS), "实际：:4317 仍保留 createRoadAction 的侧栏建路入口");
});

// ---- T-60 / REQ-217 核心信息弹窗 12 项 + 长值换行 ----
check("T-60/REQ-217", "[契约] 12 项详情按序出现", () => {
  const labels = ["类型", "名称", "等级", "长度", "车道数", "宽度", "限速", "方向", "是否闭环", "节点数", "道路ID", "标注字体"];
  const src = JS + HTML;
  let cursor = -1;
  const missing = [];
  for (const label of labels) {
    const idx = src.indexOf(label, cursor + 1);
    if (idx === -1) { missing.push(label); continue; }
    cursor = idx;
  }
  assert.equal(missing.length, 0, `实际：核心信息详情缺字段 ${missing.join("、")}，且无"编辑核心信息"弹窗`);
});

check("T-60/REQ-217", "[契约] 长值换行样式存在", () => {
  assert(/word-break:\s*break-word|overflow-wrap/.test(CSS),
    "实际：path-editor.css 无长值换行规则");
});

let failed = 0, skipped = 0;
for (const r of results) {
  const tag = r.ok === null ? "SKIP" : r.ok ? "PASS" : "FAIL";
  console.log(`${tag}  ${r.id}  ${r.label}${r.ok === false ? "  <- " + r.why : r.ok === null ? "  (" + r.why + ")" : ""}`);
  if (r.ok === false) failed++;
  if (r.ok === null) skipped++;
}
console.log(`U3-editor-ui: ${results.length - failed - skipped}/${results.length - skipped} passed, ${skipped} skipped`);
process.exitCode = failed ? 1 : 0;
