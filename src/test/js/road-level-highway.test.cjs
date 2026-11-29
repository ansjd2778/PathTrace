const fs = require("node:fs");
const assert = require("node:assert/strict");

const roadLoader = fs.readFileSync("src/main/java/path/tracing/client/RoadDataLoader.java", "utf8");
const hud = fs.readFileSync("src/main/java/path/tracing/client/NavHudRenderer.java", "utf8");
const editorHtml = fs.readFileSync("src/main/resources/webroot/path-editor.html", "utf8");
const editor = fs.readFileSync("src/main/resources/webroot/path-editor.js", "utf8");
const page = fs.readFileSync("src/main/resources/webroot/map-navigation.html", "utf8");
const demo = fs.readFileSync("src/main/resources/webroot/nav-geometry.js", "utf8");

function methodBody(source, signature) {
  const start = source.indexOf(signature);
  assert.notEqual(start, -1, `missing ${signature}`);
  const brace = source.indexOf("{", start);
  let depth = 0;
  for (let i = brace; i < source.length; i++) {
    if (source[i] === "{") depth++;
    if (source[i] === "}" && --depth === 0) return source.slice(brace, i + 1);
  }
  throw new Error(`unterminated ${signature}`);
}

// ============================================================
// 道路等级链路完整性：新增一个等级必须同步改到下面每一处。
// 这些地方全都带 default / || 兜底，漏改不会报错，只会静默降级成
// “一般道路”，或者在绘制时被整个漏掉——所以用断言把它们钉住。
// ============================================================

// ---- 1. Java：枚举、字符串解析、默认限速 ----
assert(roadLoader.includes("HIGHWAY,"), "the RoadLevel enum must declare HIGHWAY");
assert(roadLoader.includes('case "HIGHWAY": return HIGHWAY;'), "RoadLevel.from must parse HIGHWAY");
assert(methodBody(roadLoader, "private static int defaultSpeedLimit(").includes("case HIGHWAY: return 120;"),
  "HIGHWAY must have its own default speed limit");

// ---- 2. Java：绘制优先级与分桶容量必须自洽 ----
const priorityBody = methodBody(hud, "private static int roadDrawPriority(");
const priorities = [...priorityBody.matchAll(/case \w+: return (\d+);/g)].map(match => Number(match[1]));
assert.equal(priorities.length, 5, "all five road levels must be listed in roadDrawPriority");
const bucketPriorities = Number((hud.match(/ROAD_BUCKET_PRIORITIES = (\d+)/) || [])[1]);
assert(Number.isFinite(bucketPriorities), "ROAD_BUCKET_PRIORITIES must be a literal constant");
assert(Math.max(...priorities) < bucketPriorities,
  "ROAD_BUCKET_PRIORITIES must exceed the highest draw priority, "
  + "otherwise that level is neither bucketed nor iterated and is silently never drawn");
const drawRoadsBody = methodBody(hud, "private static void drawRoads(");
assert(drawRoadsBody.includes("priority < ROAD_BUCKET_PRIORITIES")
  && drawRoadsBody.includes("elevation < ROAD_BUCKET_ELEVATIONS"),
  "the road draw loop must be bounded by the bucket constants, not by hard-coded literals");
assert(hud.includes("case HIGHWAY:") && hud.includes("RD_HIGHWAY"),
  "the HUD must give HIGHWAY its own fill and edge colour");

// ---- 3. 编辑器：两个等级下拉 + 排序权重 ----
assert.equal((editorHtml.match(/value="HIGHWAY"/g) || []).length, 2,
  "both the side panel select and the meta popover select must offer the HIGHWAY option");
assert(editorHtml.includes('<option value="HIGHWAY">高速公路</option>'),
  "the new option must be labelled 高速公路");
assert(editor.includes("HIGHWAY: 4"), "the editor level rank table must include HIGHWAY");

// ---- 4. 导航页：名称、限速、绘制顺序、配色 ----
assert(page.includes('"HIGHWAY":"高速公路"'), "the navigation page level-name map must include HIGHWAY");
assert(page.includes('case "HIGHWAY":'), "the navigation page speed lookup must handle HIGHWAY");
assert(page.includes("HIGHWAY: 4"), "the navigation page draw-order table must rank HIGHWAY on top");
assert(page.includes('level === "HIGHWAY"'), "the navigation page must colour HIGHWAY");

// ---- 5. 路由权重：漏掉会让规划器主动绕开高速公路 ----
assert(demo.includes('"HIGHWAY": 0.35'),
  "the router road-level weight table must include HIGHWAY, otherwise it is priced as a normal road");
// 主要干线与快速公路同权重；一般道路其次、小巷最后
assert(demo.includes('"EXPRESSWAY": 0.6') && demo.includes('"STRATEGIC_ROUTE": 0.6'),
  "主干道必须与快速公路同级");
assert(demo.includes('"REGULAR_ROAD": 1.0') && demo.includes('"LANE": 1.4'),
  "一般道路第三、小巷第四");
// 三套算法：综合最优 / 最短距离 / 高速优先
assert(demo.includes('if (strategy === "fastest")') && demo.includes("ROAD_LEVEL_SPEED"),
  "综合最优必须按 距离÷通行速度 计算预计时间");
assert(page.includes('findNavPath(state.navGraph, originCoord, destCoord, "fastest")')
  && page.includes('"distance"') && page.includes('"highway"'),
  "导航页必须同时提供三套算法");
assert(page.includes("综合最优") && page.includes("最短距离") && page.includes("高速优先"),
  "三套算法都要有可读名称");

// ---- 6. 高速费 / ETC：字段在四个环节缺一不可 ----
assert(editor.includes("tollRate: 0,") && editor.includes("tollFee: 0,")
  && editor.includes("etcEnabled: true,"),
  "newly created roads must carry the toll rate, the computed total, and the reserved ETC flag");
assert(editor.includes("tollRate: Number(road.tollRate) || 0")
  && editor.includes("tollFee: Number(road.tollFee) || 0")
  && editor.includes("etcEnabled: road.etcEnabled !== false"),
  "the import mapper is a field whitelist rather than a spread, "
  + "so it must list the toll fields or one save/load round trip drops them");
assert(editor.includes("tollRate: Number(r.tollRate) || 0")
  && editor.includes("tollFee: Number(r.tollFee) || 0")
  && editor.includes("etcEnabled: r.etcEnabled !== false"),
  "the push payload must carry the toll fields or they never reach the save slot");
assert((editor.match(/roads: state\.roads, nodes: state\.nodes/g) || []).length >= 2,
  "the file/slot writers must keep passing the road objects directly so the toll fields survive");

// ---- 7. 收费行的出现条件、位置与算法 ----
assert(editorHtml.includes('id="roadTollField"') && editorHtml.includes('id="roadTollRate"')
  && editorHtml.includes('id="roadTollSummary"'),
  "the side panel must carry the toll rate row and its summary line");
assert(editorHtml.includes('id="popRoadTollRow"') && editorHtml.includes('id="popRoadTollRate"')
  && editorHtml.includes('id="popRoadTollSummary"'),
  "the meta popover must carry the same toll row");
assert.equal((editorHtml.match(/id="(?:roadTollField|popRoadTollRow)"[^>]*style="display:none"/g) || []).length, 2,
  "both toll rows must start hidden and only appear for the HIGHWAY level");
assert(!/id="(?:roadTollField|popRoadTollRow)"[^>]*(?:position\s*:\s*absolute|top\s*:|left\s*:)/.test(editorHtml),
  "the toll row must stay in normal document flow: appearing pushes the content below it down "
  + "one row instead of overlapping the speed limit field");
assert(editorHtml.indexOf('id="roadTollField"') > editorHtml.indexOf('id="roadSpeed"'),
  "the side-panel toll row must sit below the level/direction/speed row, not beside the speed limit");
assert(editor.includes('road?.level === "HIGHWAY"') && editor.includes("syncSideTollField()"),
  "the toll row must be gated on the road level and re-synced from the UI refresh path");
assert(editor.includes("totalLength(pts)"),
  "the toll must be computed from the road length already shown in the panel, not a second measure");
assert(editor.includes("/ 10) * rate"),
  "the fee must be length divided by 10 metres, times the per-10-metre rate");
assert(editor.includes('roadTollRateInput.addEventListener("input"')
  && editor.includes('popRoadTollRateEl.addEventListener("input", applyMetaPopoverToInputs)'),
  "both toll rate inputs must write back into the road object");
assert(editor.includes("if (document.activeElement !== roadTollRateInput)"),
  "re-syncing the panel must not overwrite the rate while the user is typing in it");
assert(editor.includes("syncSideTollField();") && editor.includes("syncPopoverTollField();"),
  "both panels must expose a toll sync entry point");
const levelHandler = editor.slice(editor.indexOf('roadLevelSel.addEventListener("change"'),
  editor.indexOf('roadTollRateInput.addEventListener("input"'));
assert(levelHandler.includes("refreshAll();"),
  "changing the level must re-sync at once so the toll row appears or disappears immediately");
const dragBranch = editor.slice(editor.indexOf('if (state.dragMode === "point"'),
  editor.indexOf('if (state.dragMode === "label")'));
assert(dragBranch.includes("syncSideTollField();"),
  "dragging a node changes the highway length, so the toll total must be recomputed live");

// ---- 8. 顶层语句绝不能让整个模块中断 ----
// init() 是本文件最后一条顶层语句；一旦它之前的任何顶层语句抛错，
// requireLogin() 就不会执行，"跳过登录"按钮永远拿不到 onclick——
// 症状正是“登录按钮点了没反应”。
assert(editor.includes("if (!roadTollField || !roadTollRateInput || !roadTollSummaryEl) return;")
  && editor.includes("if (!popRoadTollRowEl || !popRoadTollRateEl || !popRoadTollSummaryEl) return;"),
  "the toll sync helpers must bail out when their elements are missing instead of throwing");
assert(editor.includes("if (roadTollRateInput) {") && editor.includes("if (popRoadTollRateEl) {"),
  "top-level toll bindings must be guarded so a missing element cannot abort the whole module");
assert(!/^roadTollRateInput = /m.test(editor) && !/^popRoadTollRateEl = /m.test(editor),
  "the toll inputs are const bindings; assigning to them again would throw and kill the module");
assert(editor.includes("当前是以本地文件方式打开的"),
  "opening the editor as a local file must produce an explicit instruction instead of a generic failure");

// ---- 9. "点了没反应"必须能自证原因，且按钮挂载不能依赖网络 ----
assert(editorHtml.includes("window.__pmcEditorStarted = false")
  && editorHtml.includes('window.addEventListener("error"')
  && editorHtml.includes("编辑器脚本未能启动"),
  "a pre-module guard must surface module-load failures on screen instead of a silently dead button");
assert(editorHtml.indexOf("__pmcEditorStarted = false") < editorHtml.indexOf('type="module" src="path-editor.js"'),
  "the guard must run before the module so it can catch link/load failures");
assert(editor.includes("window.__pmcEditorStarted = true"),
  "the module must set the started flag once every top-level statement has run");
const loginBody = editor.slice(editor.indexOf("async function requireLogin()"),
  editor.indexOf("function loadUiSettings()"));
assert(loginBody.indexOf('document.getElementById("authSkip").onclick') < loginBody.indexOf("await tryPing()"),
  "the skip button must be wired before any network await, otherwise clicks during a slow "
  + "round trip do nothing and look like a broken button");

// ---- 10. 顶层语句不得引用更晚声明的 const/let ----
// 这一条是通用护栏：TDZ（Cannot access 'x' before initialization）会让整个模块死在那一行，
// init() 永远不执行，"跳过登录"按钮就永远拿不到 onclick，而且直到运行时才暴露。
// 曾出现过真实故障：popRoadTollRateEl 在第 987 行被顶层引用，却在第 3631 行才声明。
function stripLiterals(line) {
  return line.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '""');
}
const declLine = new Map();
editor.split("\n").forEach((line, index) => {
  const match = line.match(/^\s{0,2}(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/);
  if (match && !declLine.has(match[1])) declLine.set(match[1], index + 1);
});
const tdz = [];
editor.split("\n").forEach((line, index) => {
  const lineNo = index + 1;
  if (!/^\S/.test(line)) return;
  if (/^(?:function|async function|const|let|var|class|import|export|\/\/|\/\*|\*|\}|\{|\)|\]|;|$)/.test(line)) return;
  const code = stripLiterals(line);
  for (const [name, declaredAt] of declLine) {
    if (declaredAt > lineNo && new RegExp(`\\b${name.replace(/\$/g, "\\$")}\\b`).test(code)) {
      tdz.push(`${name}（第 ${lineNo} 行使用，第 ${declaredAt} 行才声明）`);
    }
  }
});
assert.equal(tdz.length, 0,
  "顶层语句不得在其声明之前引用该绑定，否则 TDZ 会让整个模块中断：" + tdz.join("、"));

// ---- 11. 节点信息弹窗与跨图层右键 ----
// .node-note-popup 的 CSS 只有 position:absolute 没有 left/top，外层 .map-wrap 是
// overflow:hidden，不显式定位就会落在整高画布下方被裁掉（表现为"点了没反应"）。
assert(editor.includes("nodeNotePopup.style.left") && editor.includes("nodeNotePopup.style.top"),
  "the node-note popup must be positioned explicitly when it is opened");
assert(editor.includes("pickNodeIndexAnyLayer(") && editor.includes("请先切换图层"),
  "right-clicking a node that belongs to another elevation layer must explain itself "
  + "instead of silently omitting the node menu items");
assert(editor.includes("每 10 米"),
  "the toll summary must show the per-10-metre rate next to the total");
assert(/pickNodeIndex\(screenX, screenY, worldR, excludeIndex = -1\)[\s\S]{0,400}?nodeElevationLayer\(p\) !== state\.elevationLayer/.test(editor),
  "pickNodeIndex must keep filtering by the current layer: several callers and tests rely on it");

console.log("road level chain and toll reservation checks passed");
