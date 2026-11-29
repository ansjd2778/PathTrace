const fs = require("node:fs");
const assert = require("node:assert/strict");

const loader = fs.readFileSync("src/main/java/path/tracing/client/RoadDataLoader.java", "utf8");
const client = fs.readFileSync("src/main/java/path/tracing/client/PathTracingClient.java", "utf8");
const server = fs.readFileSync("src/main/java/path/tracing/client/PathTracingWebServer.java", "utf8");
const hud = fs.readFileSync("src/main/java/path/tracing/client/NavHudRenderer.java", "utf8");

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

const hudLoad = methodBody(loader, "public static List<RoadSegment> loadRoadSegments()");
assert(!hudLoad.includes("loadRoadsInternal"), "HUD cache reads must not perform disk loading");
assert(!hudLoad.includes("3000"), "HUD cache reads must not use periodic 3000 ms reloads");
assert(client.includes("RoadDataLoader.preload();"), "client startup must preload road data in background");
assert((server.match(/RoadDataLoader\.refresh\(\);/g) || []).length >= 3,
  "all save/delete mutations must refresh the in-memory cache");
assert(loader.includes("public final int speedLimit;"),
  "road cache must retain the editor's actual speed limit");
assert(loader.includes("public final double roadWidth;"),
  "road cache must retain the editor's total road width");
const speedLookup = methodBody(hud, "private static int getCurrentSpeedLimit(double px, double py, double pz)");
assert(!speedLookup.includes("NavRouteData.getSpeedLimit"),
  "active navigation must not force one fixed speed limit for the entire route");
assert(speedLookup.includes("nearestHorizontalDistSq > roadRadius * roadRadius"),
  "speed badge must disappear when the player is outside the road corridor");
assert(speedLookup.includes("nearest.roadWidth / 2.0"),
  "road corridor must use half of the configured total road width");
assert(speedLookup.includes("return nearest.speedLimit"),
  "speed badge must use the matched road's metadata");

console.log("road data cache regression checks passed");
