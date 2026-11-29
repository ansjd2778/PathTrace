"use strict";
// 收费区（收费站范围）+ 区域删除规则 + 进入收费区自动识别。
// 断言全部基于源文件文本，不需要浏览器环境。
const path = require("path");
const fs = require("fs");
const assert = require("assert");

const webroot = path.join(__dirname, "../../main/resources/webroot");
const editor = fs.readFileSync(path.join(webroot, "path-editor.js"), "utf8");
const editorHtml = fs.readFileSync(path.join(webroot, "path-editor.html"), "utf8");
const navHtml = fs.readFileSync(path.join(webroot, "map-navigation.html"), "utf8");

// ---- 1. 区域类型新增"收费区" ----
assert(editorHtml.includes('<option value="toll">收费区</option>'),
  "区域类型下拉必须提供 收费区（value=toll）");
assert(editorHtml.includes('id="depTollInfoRow"') && editorHtml.includes('id="depTollInfo"'),
  "区域编辑弹窗必须有显示自动识别结果的那一行");

// ---- 2. 收费区=淡黄色，透明度与城区一致 ----
assert(editor.includes('ctx.fillStyle = "rgba(247,220,111,0.1)";')
  && editor.includes('ctx.strokeStyle = "rgba(247,220,111,0.3)";'),
  "收费区必须画成淡黄色，且透明度与城区一致（填充 0.1 / 描边 0.3）");
assert(editor.includes('ctx.fillStyle = "rgba(46,204,113,0.1)";'),
  "城区必须保留自己的颜色（不能被收费区分支覆盖掉）");
assert(editor.includes("function districtDrawRank(type)")
  && editor.includes('if (type === "toll") return 2;'),
  "收费区必须绘制在城市/城区之上");

// ---- 3. 区域删除：必须点名称标签，点内部任意位置不删除 ----
assert(editor.includes("function hitDistrictLabelIdx(sx, sy)"),
  "删除必须命中区域的名称标签");
assert(/function pickDistrictForDelete[\s\S]{0,500}?hitDistrictLabelIdx\(sx, sy\)[\s\S]{0,500}?return -1;/.test(editor),
  "pickDistrictForDelete 必须以标签命中为准，而不是区域内任意一点");
const roadDelete = editor.slice(editor.indexOf('if (state.mode === "delete") {'),
  editor.indexOf('if (state.mode === "district") {'));
assert(roadDelete.length > 0 && roadDelete.includes("pickDistrictForDelete("),
  "道路工具栏的删除工具必须能通过名称标签删除区域");
assert(!roadDelete.includes("hitSavedDistrictIdx("),
  "道路删除工具不能因为点在区域内部就删除整个区域");
const buildingDelete = editor.slice(editor.indexOf('if (state.mode === "building-delete") {'),
  editor.indexOf('if (state.mode === "building-merchant") {'));
assert(buildingDelete.length > 0 && buildingDelete.includes("pickDistrictForDelete("),
  "地标删除工具必须遵循同一条标签规则");
assert(!buildingDelete.includes("const di = hitSavedDistrictIdx("),
  "地标删除工具也不能按区域内部命中删除");
assert(editor.includes('showStatus("删除区域失败："'),
  "删除区域失败必须说明原因，不能毫无反应");

// ---- 4. 收费区自动识别：区域内节点所属路线中等级最高的一条 ----
assert(editor.includes("function tollZoneRoadName(district)"),
  "编辑器必须能由收费区内的节点推导出所属高速");
assert(/function tollZoneRoadName[\s\S]{0,900}?state\.roads\.filter/.test(editor),
  "tollZoneRoadName 必须扫描全部道路");
assert(!/function tollZoneRoadName[\s\S]{0,900}?isCurrentLayerRoad/.test(editor),
  "tollZoneRoadName 不能按当前图层过滤，否则识别出的高速会随正在查看的图层变化");
assert(editor.includes("syncDistrictTollInfo")
  && editor.includes('document.getElementById("depType").addEventListener("change", syncDistrictTollInfo)'),
  "弹窗必须显示并实时刷新识别出的高速");
assert(editor.includes("const rankOf = { LANE: 0, REGULAR_ROAD: 1, STRATEGIC_ROUTE: 2, EXPRESSWAY: 3, HIGHWAY: 4 };"),
  "识别必须按道路等级取最高的一条（高速公路优先）");

// ---- 5. 导航页：类型映射 + 区域不显示 + 进入范围自动播报 ----
assert(navHtml.includes('d.type === "toll" ? "toll" : "district"'),
  "导航页的存档转换必须保留收费区类型");
// 按要求：区域（城区/收费区）在导航页完全不显示
assert(navHtml.includes("if (false && state.dataset.districts"),
  "导航页不应绘制区域（含收费区）");
assert(!navHtml.includes('"rgba(247,220,111,0.05)"'),
  "收费区配色不应再出现在导航页的绘制代码中");
// 收费区仍然参与"进入收费站"的识别（只是不画出来）
assert(navHtml.includes("function checkTollZoneEntry()") && navHtml.includes("checkTollZoneEntry();"),
  "玩家位置刷新时必须触发收费区进入检测");
assert(/if \(state\._tollZoneId === zone\.id\) return;/.test(navHtml),
  "停留在同一收费区内只能播报一次");
assert(navHtml.includes('"已进入 " + roadName'),
  "进入收费区必须播报识别出的高速名称");
assert(navHtml.includes("function pointInPolygon(x, z, polygon)"),
  "导航页需要自己的点在多边形内判定");

console.log("toll-zone tests passed");
