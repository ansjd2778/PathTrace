"use strict";
// 编辑器美术规格（源码级断言，配合 editor-zoom-runtime 的运行时实测）：
//   随缩放、比例严格一致：道路/连接段线宽、节点圆圈/选中环/吸附圈、区域/建筑轮廓、
//                        区域顶点、网格、吸附预览、单向箭头
//   固定屏幕尺寸：节点/区域/道路/建筑名称与场所图标、玩家三角与其白边
const path = require("path");
const fs = require("fs");
const assert = require("assert");

const webroot = path.join(__dirname, "../../main/resources/webroot");
const editor = fs.readFileSync(path.join(webroot, "path-editor.js"), "utf8");

// ---- 1. 统一系数：当前规格是"全部固定屏幕尺寸"，系数恒为 1 ----
assert(editor.includes("function zoomSizeScale()"), "必须有统一的缩放尺寸系数");
assert(/function zoomSizeScale\(\)\s*\{\s*return 1;\s*\}/.test(editor),
  "当前规格下系数必须恒为 1（所有图元固定屏幕尺寸）");
assert(editor.includes("function zoomPx(size)"), "必须保留 zoomPx(size)（恢复随缩放只需改系数）");

// ---- 2. 随缩放管线仍然完好（方便一行恢复；系数为 1 时即为固定）----
for (const marker of [
  "const zs = zoomSizeScale();",
  "const innerWidth = Math.max(minWidth * zs, roadWidth * ROAD_VISUAL_SCALE * zs);",
  "const r = zoomPx(9);",
  "ctx.arc(sp.x, sp.y, zoomPx(9), 0, Math.PI * 2)",
  "ctx.arc(sp.x, sp.y, zoomPx(13), 0, Math.PI * 2)",
  "ctx.arc(nsp.x, nsp.y, zoomPx(21), 0, Math.PI * 2)",
  "ctx.arc(csSp.x, csSp.y, zoomPx(3), 0, Math.PI * 2)",
  "ctx.lineWidth = (lw || 1) * zoomSizeScale();",
  "ctx.lineWidth = zoomPx(1)",
  "ctx.lineWidth = zoomPx(2.5)"
]) {
  assert(editor.includes(marker), "缩放管线被破坏（应保留，便于恢复）：" + marker);
}

// ---- 3. 名称类：必须固定屏幕尺寸 ----
assert(/function roadLabelFontPx\(road\)\s*\{\s*return road && road\.labelFontSize \? road\.labelFontSize : 11;/.test(editor),
  "道路名称字号必须固定，不能乘缩放系数");
for (const marker of [
  'ctx.font = "10px sans-serif";',
  "ctx.font = \"bold 10px 'PingFang SC','Microsoft YaHei',sans-serif\";",
  'ctx.font = "14px sans-serif";',
  'ctx.font = "9px sans-serif";'
]) {
  assert(editor.includes(marker), "名称字号应固定：" + marker);
}
assert(editor.includes('? "bold 11px \'PingFang SC\',\'Microsoft YaHei\',sans-serif"\n          : "10px'),
  "建筑多行名称字号应固定（首行加粗 11px，其余 10px）");
assert(!/ctx\.font = zoomPx\(/.test(editor), "名称字号不得再使用 zoomPx");

// ---- 4. 玩家三角与其白边：固定屏幕尺寸 ----
const markerBlock = editor.slice(editor.indexOf("function drawPlayerMarker"),
  editor.indexOf("function draw()"));
assert(!/^\s*ctx\.scale\(/m.test(markerBlock),
  "玩家三角不得套缩放变换（要求固定尺寸）");
assert(markerBlock.includes("ctx.lineWidth = 2.2;"),
  "玩家三角白边必须固定为 2.2px");

// ---- 5. 随缩放图元里不得残留固定尺寸字面量 ----
assert(!/ctx\.arc\([^,]+, [^,]+, [0-9]+/.test(editor), "仍有固定半径的 arc");
const fixedLineWidths = (editor.match(/ctx\.lineWidth = [0-9][\d.]*;/g) || [])
  .filter(hit => hit !== "ctx.lineWidth = 2.2;");
assert.equal(fixedLineWidths.length, 0, "仍有固定线宽：" + fixedLineWidths.join("、"));

// ---- 6. 命中判定与视觉尺寸同步 ----
const pickBlock = editor.slice(editor.indexOf("function pickConnectionHit"),
  editor.indexOf("function pickLayerTransitionHit"));
assert(pickBlock.includes("zoomPx(effectiveRoadWidth(road) * 0.72 / 2)"),
  "道路段命中容差必须随同一系数变化");
assert(pickBlock.includes("zoomPx(connectionVisualWidth(conn) * 0.72 / 2)"),
  "连接段命中容差必须随同一系数变化");

console.log("editor-art-scaling tests passed");
