const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");

function extractFunction(source, name) {
  let start = source.indexOf(`function ${name}(`);
  if (start < 0) start = source.indexOf(`async function ${name}(`);
  assert.notEqual(start, -1, `missing function ${name}`);
  if (source.slice(Math.max(0, start - 6), start) === "async ") start -= 6;
  const openParen = source.indexOf("(", start);
  let parenDepth = 0;
  let closeParen = -1;
  for (let i = openParen; i < source.length; i++) {
    if (source[i] === "(") parenDepth++;
    if (source[i] === ")" && --parenDepth === 0) {
      closeParen = i;
      break;
    }
  }
  const brace = source.indexOf("{", closeParen);
  let depth = 0;
  for (let i = brace; i < source.length; i++) {
    if (source[i] === "{") depth++;
    if (source[i] === "}" && --depth === 0) return source.slice(start, i + 1);
  }
  throw new Error(`unterminated function ${name}`);
}

function extractBlock(source, marker) {
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `missing ${marker}`);
  const brace = source.indexOf("{", start);
  let depth = 0;
  for (let i = brace; i < source.length; i++) {
    if (source[i] === "{") depth++;
    if (source[i] === "}" && --depth === 0) return source.slice(start, i + 1);
  }
  throw new Error(`unterminated ${marker}`);
}

async function main() {
  const editorSource = fs.readFileSync("src/main/resources/webroot/path-editor.js", "utf8");
  const editorContext = {
    state: { mapWidth: 200, mapHeight: 100, view: { scale: 2, ox: 0, oy: 0 } }
  };
  vm.createContext(editorContext);
  vm.runInContext(extractFunction(editorSource, "toScreen"), editorContext);
  vm.runInContext(extractFunction(editorSource, "toWorld"), editorContext);
  assert.equal(editorContext.toScreen(0, 10).y, 70, "editor +Z must point down");
  assert.equal(editorContext.toWorld(100, 70).z, 10, "editor screen/world Z transforms must be inverse");

const html = fs.readFileSync("src/main/resources/webroot/map-navigation.html", "utf8");
assert(html.includes("roadWorldWidth(lc, roadWidth) * 0.72"), "navigation roads must use the reduced visual scale");
assert(html.includes("return roadWorldWidth(edge?.laneCount, edge?.roadWidth) / 2"),
  "visual road scaling must not shrink the navigation deviation boundary");
assert(html.includes("road.closed === true && indices.length >= 3"),
  "navigation conversion must add the closing segment for loop roads");
  let postedPayload = null;
  const mapContext = {
    state: {
      mapWidth: 200, mapHeight: 100, view: { scale: 2, ox: 0, oy: 0 },
      navRoutes: [{
        points: [
          { x: -2, z: 0 }, { x: 0, z: 0 }, { x: 10, z: 0 },
          { x: 10, z: 10 }, { x: 12, z: 10 }
        ],
        roadStartIndex: 1,
        roadEndIndex: 3,
        distance: 24,
        strategy: "distance",
        edges: [
          { auxiliary: true, path: [{ x: -2, z: 0 }, { x: 0, z: 0 }] },
          { roadId: "A", roadLevel: "REGULAR_ROAD", distance: 10,
            path: [{ x: 0, z: 0 }, { x: 10, z: 0 }] },
          { roadId: "B", roadLevel: "REGULAR_ROAD", distance: 10,
            path: [{ x: 10, z: 0 }, { x: 10, z: 10 }] },
          { auxiliary: true, path: [{ x: 10, z: 10 }, { x: 12, z: 10 }] }
        ]
      }],
      navDest: {
        x: 12, z: 10, label: "测试建筑", kind: "建筑",
        arrivalPolygons: [[{ x: 10, z: 8 }, { x: 14, z: 8 }, { x: 14, z: 12 }, { x: 10, z: 12 }]]
      },
      activeNavStrategy: null,
      activeNavDestination: null,
      navSelectedIdx: -1,
      deviationSamples: 0
    },
    window: { location: { protocol: "http:" } },
    confirm: () => true,
    getCrossLayerInstruction: () => null,
    getNavApiBase: () => "",
    isFileProtocol: () => false,
    showNavToast: () => {},
    pushLatestRoadData: async () => {},
    draw: () => {},
    routeOptions: { querySelector: () => null },
    fetch: async (_url, options) => {
      postedPayload = JSON.parse(options.body);
      return { ok: true, status: 200, json: async () => ({ points: 5 }) };
    },
    console
  };
  vm.createContext(mapContext);
  for (const name of ["toScreen", "toWorld", "pointToPolygonEdgeDistance",
    "isPointInsidePolygon", "hasArrivedAtDestination", "_findSearchItemByName",
    "lineDistance", "segmentPath", "distanceToSegmentPath", "roadWorldWidth", "roadLineWidth", "pickFeature", "pushRouteToGame"]) {
    vm.runInContext(extractFunction(html, name), mapContext);
  }
  assert.equal(mapContext.toScreen(0, 10).y, 70, "navigation +Z must point down");
  assert.equal(mapContext.toWorld(100, 70).z, 10, "navigation transforms must be inverse");
  assert.equal(mapContext.hasArrivedAtDestination({ x: 9, z: 10 }, mapContext.state.navDest), true,
    "player within two blocks of a building must arrive");
  assert.equal(mapContext.hasArrivedAtDestination({ x: 7.9, z: 10 }, mapContext.state.navDest), false,
    "player farther than two blocks from a building must not arrive");

  mapContext.state.dataset = {
    locations: [], busStops: [],
    roads: [{ id: "CURVE", segments: [{
      start: { x: 0, z: 0 }, end: { x: 10, z: 0 },
      path: [{ x: 0, z: 0 }, { x: 0, z: 10 }, { x: 10, z: 10 }, { x: 10, z: 0 }]
    }] }]
  };
  mapContext.coordText = { textContent: "" };
  mapContext.distance2D = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
  assert.equal(mapContext.pickFeature(100, 70)?.kind, "road",
    "curved road picking must follow the rendered path instead of its endpoint chord");

  await mapContext.pushRouteToGame(0);
  assert.deepEqual(postedPayload.turns.map(t => ({ direction: t.direction, pointIndex: t.pointIndex })),
    [{ direction: "RIGHT", pointIndex: 2 }],
    "road transition must map to the actual route vertex even with access edges");
  assert.deepEqual(postedPayload.arrivalPolygons[0][0], [10, 8],
    "building arrival polygon must be sent to the game");

  mapContext.state.searchItems = [
    { id: "building_a", label: "同名建筑", coord: { x: 1, z: 1 } },
    { id: "building_b", label: "同名建筑", coord: { x: 9, z: 9 } }
  ];
  assert.equal(mapContext._findSearchItemByName("同名建筑", "building_b").id, "building_b",
    "a selected duplicate search result must keep its own identity");

  mapContext.state.navRoutes = [{
    points: [
      { x: -2, z: 0 }, { x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 10 },
      { x: 0, z: 10 }, { x: 0, z: 0 }, { x: 10, z: 0 }, { x: 12, z: 0 }
    ],
    roadStartIndex: 1,
    roadEndIndex: 6,
    distance: 54,
    strategy: "distance",
    edges: [
      { auxiliary: true, path: [{ x: -2, z: 0 }, { x: 0, z: 0 }] },
      { roadId: "LOOP", roadLevel: "REGULAR_ROAD", distance: 40,
        path: [{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 10 }, { x: 0, z: 10 }, { x: 0, z: 0 }] },
      { roadId: "EXIT", roadLevel: "REGULAR_ROAD", distance: 10,
        path: [{ x: 0, z: 0 }, { x: 10, z: 0 }] },
      { auxiliary: true, path: [{ x: 10, z: 0 }, { x: 12, z: 0 }] }
    ]
  }];
  await mapContext.pushRouteToGame(0);
  assert.deepEqual(postedPayload.turns.map(t => ({ direction: t.direction, pointIndex: t.pointIndex })),
    [{ direction: "RIGHT", pointIndex: 5 }],
    "a loop returning to the same coordinate must use the later route occurrence");

  const javaSource = fs.readFileSync("src/main/java/path/tracing/client/NavRouteData.java", "utf8");
  const distanceMethod = extractBlock(javaSource, "getBlocksToNextTurn(double px, double pz)");
  assert(distanceMethod.includes("updateRouteProgress(px, pz)"),
    "distance reads must refresh route progress from the current player position");
  assert(!distanceMethod.includes("dist(px, pz, projectedX, projectedZ)"),
    "turn distance must not grow from lateral projection distance");
  const progressMethod = extractBlock(javaSource,
    "findClosestRouteProgress(double px, double pz,");
  assert(!progressMethod.includes("double py") && !progressMethod.includes("playerDy"),
    "2D navigation progress must not freeze because of route/player height differences");
  assert(javaSource.includes("findClosestRouteProgress(px, pz, 0, points.size() - 1)"),
    "route progress must include origin and destination access segments");

  console.log("navigation guidance regression checks passed");
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
