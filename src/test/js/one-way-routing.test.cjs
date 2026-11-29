const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");

function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `missing function ${name}`);
  const brace = source.indexOf("{", start);
  let depth = 0;
  for (let i = brace; i < source.length; i++) {
    if (source[i] === "{") depth++;
    if (source[i] === "}" && --depth === 0) return source.slice(start, i + 1);
  }
  throw new Error(`unterminated function ${name}`);
}

async function main() {
  const html = fs.readFileSync("src/main/resources/webroot/map-navigation.html", "utf8");
  const context = { console };
  vm.createContext(context);
  vm.runInContext(extractFunction(html, "computeImportedBounds"), context);
  vm.runInContext(extractFunction(html, "convertEditorSaveToDataset"), context);

  const snapshot = {
    roads: [{
      roadId: "ONE_WAY",
      name: "测试单行路",
      pointIndices: [0, 1],
      elevationLayer: "GROUND",
      oneWay: true,
      oneWayDirection: "FORWARD"
    }],
    nodes: [{ x: 0, z: 0 }, { x: 10, z: 0 }]
  };
  let dataset = context.convertEditorSaveToDataset({ snapshot });
  let segment = dataset.roads[0].segments[0];
  assert.equal(segment.bidirectional, false, "单行道不得生成反向边");
  assert.deepEqual({ x: segment.start.x, z: segment.start.z }, { x: 0, z: 0 });
  assert.deepEqual({ x: segment.end.x, z: segment.end.z }, { x: 10, z: 0 });

  const moduleSource = fs.readFileSync("src/main/resources/webroot/nav-geometry.js", "utf8");
  const pmcms = await import(`data:text/javascript;base64,${Buffer.from(moduleSource).toString("base64")}`);
  let graph = pmcms.buildNavGraph(dataset);
  assert.equal(graph.edges.length, 1, "单行道路段只能有一条允许方向的图边");
  assert(pmcms.findNavPath(graph, { x: 2, z: 0 }, { x: 8, z: 0 }), "顺行应能规划路线");
  assert.equal(pmcms.findNavPath(graph, { x: 8, z: 0 }, { x: 2, z: 0 }), null,
    "逆行不得规划路线");

  snapshot.roads[0].oneWayDirection = "REVERSE";
  dataset = context.convertEditorSaveToDataset({ snapshot });
  segment = dataset.roads[0].segments[0];
  assert.deepEqual({ x: segment.start.x, z: segment.start.z }, { x: 10, z: 0 });
  assert.deepEqual({ x: segment.end.x, z: segment.end.z }, { x: 0, z: 0 });
  graph = pmcms.buildNavGraph(dataset);
  assert(pmcms.findNavPath(graph, { x: 8, z: 0 }, { x: 2, z: 0 }), "反向设置后的顺行应能规划");
  assert.equal(pmcms.findNavPath(graph, { x: 2, z: 0 }, { x: 8, z: 0 }), null,
    "反向设置后原方向不得通行");

  console.log("one-way routing regression checks passed");
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
