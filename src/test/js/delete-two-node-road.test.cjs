// 其余道路仍然必须先分割，避免误删中间路段。
const fs = require("node:fs");
const assert = require("node:assert/strict");
const editor = fs.readFileSync("src/main/resources/webroot/path-editor.js", "utf8");
// 点击道路名称的路径
assert(editor.includes("const simpleRoadLabel = hitAnyRoadLabel(sx, sy);"),
  "the delete tool must check the road name label first");
assert(editor.includes('if (simpleRoad && (simpleRoad.pointIndices || []).length === 2) {'),
  "only a two-node road may be deleted straight from its name label");
// 点击线段的路径（同样是两点道路）
assert(editor.includes('if (hitRoad && (hitRoad.pointIndices || []).length === 2) {'),
  "clicking the segment of a two-node road must offer the same direct deletion");
assert(editor.includes("道路内部路段不能直接删除，请使用分割工具后分别处理道路"),
  "roads with more than two nodes must still require the split tool");
// 删除后要保持状态一致
assert(editor.includes("deleteRoadAndGeometry(simpleRoadLabel.roadIdx);"),
  "deleting from the label must remove the road from the road list");
assert(editor.includes("deleteRoadAndGeometry(connHit.roadIdx);"),
  "deleting from the segment must remove the road from the road list");
assert(editor.includes("state.activeRoadIndex = state.roads.length > 0 ? state.roads.length - 1 : -1;"),
  "the active road index must stay valid after deleting a road");
console.log("two-node road delete checks passed");
