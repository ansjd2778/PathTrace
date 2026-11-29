const fs = require("node:fs");
const assert = require("node:assert/strict");

const reader = fs.readFileSync("src/main/java/path/tracing/client/MtrDataReader.java", "utf8");
const server = fs.readFileSync("src/main/java/path/tracing/client/PathTracingWebServer.java", "utf8");

assert(reader.includes('isModLoaded("mtr")'), "MTR integration must be optional");
assert(reader.includes('Class.forName("mtr.client.ClientData")'), "MTR 3.x data must be read without a hard dependency");
assert(reader.includes('getField("STATIONS")') && reader.includes('getField("PLATFORMS")')
  && reader.includes('getField("ROUTES")') && reader.includes('getField("RAILS")'),
  "stations, platforms, routes and rails must all be captured");
assert(reader.includes('"TRAIN".equals'), "the first railway reader must exclude non-rail MTR transport modes");
assert(reader.includes('"HIGH_SPEED".equals(routeType)') && reader.includes('"NORMAL".equals(routeType)')
  && reader.includes('"LIGHT_RAIL".equals(routeType)') && reader.includes("isNavigableRoute(route)"),
  "railway navigation must expose high-speed, normal, and light-rail routes");
assert(reader.includes("navigableStationIds.contains(stationId)"),
  "stations must be selected from navigable train route stops rather than their names");
assert(reader.includes("playerX >= minX") && reader.includes("playerZ >= minZ")
  && reader.includes('"insideHighSpeedStation"') && reader.includes('"insideNavigableTrainStation"'),
  "player location must be classified using the inclusive MTR station rectangle");
assert(reader.includes("highSpeedStationIds.contains(currentStation.get(\"id\").getAsString())"),
  "normal and light-rail stations must not be mislabeled as high-speed stations");
assert(reader.includes("area < currentStationArea"),
  "overlapping station ranges must choose the most specific station");
assert(reader.includes('Long.toString(platformId)') && reader.includes('addProperty("id", idString(value))'),
  "64-bit MTR ids must be serialized as strings so JavaScript does not lose route links");
assert(reader.includes('getField("SCHEDULES_FOR_PLATFORM")')
  && reader.includes('numberField(schedule, "arrivalMillis")'),
  "next-train detection must consume MTR's live per-platform schedule rather than fixed waits");
assert(reader.includes('arrivalMillis < scheduleDetectedAt') && reader.includes('navigableRouteIds.contains(routeId)'),
  "expired arrivals and schedules for unrelated routes must be rejected");
assert(reader.includes('item.add("upcomingArrivals", arrivals)')
  && reader.includes('item.add("nextArrival", upcomingArrivals.get(0).deepCopy())'),
  "each platform snapshot must retain its next detected train and upcoming route-matched arrivals");
assert(reader.includes("arrivalsPerRoute") && reader.includes("retained >= 4")
  && reader.includes("arrivals.size() >= 64"),
  "busy shared platforms must retain live arrivals for each route instead of truncating globally");
assert(reader.includes('getField("TRAINS")') && reader.includes('method(train, "isPlayerRiding"')
  && reader.includes('method(train, "getElapsedDwellTicks")'),
  "live train snapshots must expose player riding state and real dwell progress");
assert(server.includes('"/mtr/data"') && server.includes("MtrDataReader.getSnapshot()"),
  "MTR snapshot must be available through a read-only web API");

// Regression: the 1 Hz snapshot rebuild used to run on the client thread forever, whether or not
// anything read it, and every rail edge paid two uncached getField lookups plus getMethod/invoke.
// With tens of thousands of rail edges that is a periodic stall during ordinary play.
assert(reader.includes("DEMAND_WINDOW_MS") && reader.includes("now - lastDemandAt > DEMAND_WINDOW_MS"),
  "the snapshot rebuild must stop when nothing has requested it recently");
assert(reader.includes("REBUILD_INTERVAL_MS") && reader.includes("now - lastBuildAt < minInterval"),
  "demanded snapshots must still be throttled to one rebuild per interval");
// MtrNavigationData 每 5 tick 就会 getSnapshot()，需求永远存在，因此真正决定卡顿频率的是
// 间隔；间隔必须按上一次实测耗时自适应退避，否则每次重建都吃满帧预算。
assert(reader.includes("Math.max(REBUILD_INTERVAL_MS, lastRebuildMs * 60L)"),
  "the rebuild interval must back off according to the measured rebuild cost");
assert(reader.includes("if (elapsedMs > 0) lastRebuildMs = elapsedMs;"),
  "the measured rebuild cost must be recorded for the adaptive backoff");
assert(reader.includes("SLOW_REBUILD_WARN_MS = 8L"),
  "the slow-rebuild threshold must stay low enough to reveal 10~30ms hitches in the log");
assert(reader.includes("FIELD_CACHE") && reader.includes("METHOD_CACHE")
  && reader.includes("cachedField") && reader.includes("cachedMethod"),
  "reflection members must be resolved once per class instead of once per rail edge");
assert(!reader.includes("value.getClass().getField(name)") && !reader.includes("value.getClass().getMethod(name)"),
  "uncached per-object reflection lookups must not come back into the hot loops");
assert(!reader.includes("return snapshot.deepCopy()"),
  "serving the snapshot must not deep-copy the whole tree on every HTTP poll");
assert(reader.includes("SLOW_REBUILD_WARN_MS") && reader.includes("warnSlowRebuild"),
  "a rebuild that blocks the client thread must be logged with its measured cost");

console.log("MTR data reader checks passed");
