const fs = require("node:fs");
const assert = require("node:assert/strict");

const page = fs.readFileSync("src/main/resources/webroot/map-navigation.html", "utf8");

assert(page.includes("function planMtrNavigation({ preserveViewport = false } = {})")
  && page.includes("routeBounds && !preserveViewport")
  && page.includes("planMtrNavigation({ preserveViewport: true })"),
  "changing railway route preference must replan without forcing the map viewport to move");
const inlineScripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1]);
inlineScripts.forEach(script => new Function(script));

assert(page.includes('id="mapModeToggle"') && page.includes("toggleMapMode"),
  "the navigation map must expose a road/MTR layer switch");
assert(page.includes('fetch(getNavApiBase() + "/api/mtr/data"'),
  "the MTR layer must use the live mod snapshot rather than demo data");
assert(page.includes("route.stops || []") && page.includes("stationById.get(String(stop.stationId))"),
  "route geometry must follow MTR stop order");
assert(page.includes("mtrColor(route.color)"),
  "each MTR route must use its configured line color");
assert(page.includes("drawMtrInterchange") && page.includes("routeCount > 1"),
  "stations shared by multiple routes must use the interchange symbol");
assert(page.includes("drawMtrText(station.name") && page.includes("drawMtrText(route.name"),
  "station and route names must be rendered above the railway diagram");
assert(page.includes('state.mapMode === "mtr"') && page.includes("drawMtrNetwork();"),
  "the railway layer must render independently from the road map");
assert(page.includes("mtrRouteName") && page.includes("mtrLogicalRoutes"),
  "opposite directions must be collapsed into one named railway line");
assert(page.includes("mtrDisplayPaths") && page.includes("mtrPathFits"),
  "overlapping express/local services must render through the most complete all-stop path");
assert(page.includes("mtrSchematicPath") && page.includes("traceMtrSchematicSegment"),
  "railway lines must use an MTR-style horizontal, vertical, and 45-degree schematic path");
assert(page.includes('id="mtrOriginInput"') && page.includes('id="mtrDestInput"')
  && page.includes("planMtrNavigation"), "railway navigation must accept station-only endpoints");
assert(page.includes("activeSegmentKeys") && page.includes("mtrSegmentKey") && page.includes('"#bac2cc"'),
  "unselected line segments and stations must turn gray after planning");
assert(page.includes('route.routeType === "HIGH_SPEED"')
  && page.includes("navigating && activeRouteKeys.has(route.key)"),
  "normal and light-rail routes must stay hidden until selected by navigation");
assert(page.includes("visibleRoutes") && page.includes("if (!routeKeys.length) return"),
  "stations belonging only to hidden route types must also stay hidden");
assert(page.includes("nearestMtrStationToPlayer") && page.includes('data-player-nearest="true"'),
  "railway endpoint search must offer the player's nearest navigable station");
assert(page.includes('width: 70%') && page.includes('.mtr-nav { width: 100%; }'),
  "railway endpoint controls must be 30 percent shorter without breaking mobile layout");
assert(page.includes("highSpeedCount") && page.includes("normalCount") && page.includes("lightRailCount"),
  "the MTR status must report each navigable railway type accurately");
assert(page.includes("mtrEstimatedTransferCost") && page.includes("mtrDetectedWaitSeconds")
  && page.includes("mtrEstimatedTravelCost"),
  "railway planning must combine travel, platform transfer, and detected waiting time");
assert(page.includes('data-mtr-preference="default"') && page.includes('data-mtr-preference="bus"')
  && page.includes('data-mtr-preference="metro"')
  && page.includes('data-mtr-preference="highSpeed"'),
  "railway navigation must expose default, bus, metro, and high-speed preferences");
assert(page.includes("mtrPreferenceMultiplier") && page.includes("travelCost"),
  "the selected railway preference must affect route allocation cost");
assert(page.includes("mtrPreferenceBoardingPenalty") && page.includes("preferencePenalty"),
  "priority modes must strongly prefer their selected category while preserving fallback routes");
assert(page.includes('.mtr-preference.visible { display:grid; }')
  && page.includes("updateMtrPreferenceVisibility()"),
  "route preferences must stay hidden until both railway endpoints are selected");
assert(page.includes('!e.target.closest("#mtrNav")') && page.includes("dismissMtrEndpointSearch()"),
  "clicking outside the railway endpoint controls must dismiss and blur their search UI");
assert(page.includes("MIN_MAP_SCALE = 0.05") && page.includes("7.5 / s"),
  "the railway map must support a wider zoom-out range and larger station symbols");
assert(page.includes("grid-template-rows: 40px 40px") && page.includes("grid-row: 1 / 3"),
  "the origin and destination selectors must be stacked with one shared planning button");
assert(page.includes('id="mtrItinerary"') && page.includes("renderMtrItinerary"),
  "railway planning must render a dedicated transfer itinerary");
assert(page.includes("前方到 <b>") && page.includes('index === legs.length - 1 ? "下车" : "换乘"'),
  "each itinerary leg must show only its next transfer or final alighting station");
assert(page.includes('class="mtr-leg-toggle"') && page.includes("stops.hidden = expanded"),
  "the stop list must start collapsed and expand on the first arrow click");
assert(page.includes("font-size:14.3px") && page.includes("width:10.4px")
  && page.includes("border:2.6px solid var(--line-color)"),
  "expanded station names and symbols must be consistently colored and 30 percent larger");
assert(page.includes("const muted = navigating && !activeStationIds.has(stationId)"),
  "stations skipped by an express service, including their labels, must render gray");
assert(page.includes("function resetMtrNavigation()") && page.includes('e.key === "Escape" && state.mapMode === "mtr"'),
  "Escape must return a planned railway view to the clean railway home state");
assert(page.includes('delete input.dataset.stationId') && page.includes('mtrRoutePanel.classList.remove("visible", "selected")'),
  "leaving railway navigation must clear selected stations and stale route results");
assert(page.includes('addEventListener("dblclick", pushMtrNavigationPreview)')
  && page.includes('fetch(getNavApiBase() + "/api/mtr/nav/preview"'),
  "double-click must push the preview-only railway plan to the mod");

const server = fs.readFileSync("src/main/java/path/tracing/client/PathTracingWebServer.java", "utf8");
assert(server.includes('"/mtr/nav/preview"') && server.includes("MtrNavigationData.activate(body)")
  && server.includes('"active", true'),
  "double-clicked railway plans must activate the game-side itinerary");

const helperSource = page.slice(page.indexOf("function mtrPathIds"), page.indexOf("function mtrSegmentKey"));
const loadHelpers = new Function(`${helperSource}; return { mtrDisplayPaths, mtrPathFits, mtrClassifyServices };`);
const { mtrDisplayPaths, mtrPathFits, mtrClassifyServices } = loadHelpers();
const station = id => ({ id });
const allStops = [station("A"), station("B"), station("C"), station("D")];
const express = [station("A"), station("C"), station("D")];
const reverse = [...allStops].reverse();
const branch = [station("A"), station("X"), station("Y")];
assert.equal(mtrPathFits(express, allStops), true, "express stops must fit the all-stop path");
assert.deepEqual(mtrDisplayPaths([express, reverse, allStops, branch]), [allStops],
  "each logical route must render only its single most complete all-stop path");
const namedPath = (ids, name) => {
  const path = ids.map(station);
  path.mtrOriginalName = name;
  return path;
};
const classifiedLocal = namedPath(["A", "B", "C", "D"], "测试线");
const classifiedExpress = namedPath(["A", "C", "D"], "测试线");
assert.deepEqual(mtrClassifyServices([classifiedLocal, classifiedExpress]).map(result => result?.type),
  ["local", "express"], "ordered shared stops and a lower stop count must cross-validate an express service");
const directionA = namedPath(["A", "B", "C"], "普通线路>A");
const directionB = namedPath(["C", "B", "A"], "普通线路>C");
assert.deepEqual(mtrClassifyServices([directionA, directionB]), [null, null],
  "opposite directions without speed evidence must not be labelled as local services");
assert.deepEqual(mtrClassifyServices([namedPath(["A", "B", "C"], "孤立线路")]), [null],
  "a standalone route must not display a local-service suffix");
const qfp1A = namedPath(["A", "B", "C", "B"], "秋兽聚巴士|QFP Bus||1A>秋叶原");
const qfp12X = namedPath(["B", "D", "A"], "秋兽聚巴士|QFP Bus||12X>滨港");
assert.deepEqual(mtrClassifyServices([qfp1A, qfp12X]), [null, null],
  "partly shared QFP lines must not be mistaken for local and express variants");
const keywordLocal = namedPath(["A", "B", "C", "D"], "机场线普通车");
const keywordExpress = namedPath(["A", "C", "D"], "机场线快速");
assert.deepEqual(mtrClassifyServices([keywordLocal, keywordExpress]).map(result => result?.type),
  ["local", "express"], "service names must reinforce the station-count and ordered-subset evidence");

const identitySource = page.slice(page.indexOf("function mtrRouteServiceCode"), page.indexOf("function mtrRouteKey"));
const identityHelpers = new Function(`${identitySource}; return {
  mtrRouteServiceCode, mtrRouteName, mtrRouteCategoryScores, mtrRouteCategory,
  mtrPreferenceMultiplier, mtrPreferenceBoardingPenalty, mtrRouteGradeMultiplier,
  mtrEstimatedTravelCost, mtrDetectedWaitSeconds,
  mtrEstimatedTransferWalkSeconds, mtrEstimatedTransferCost
};`)();
assert.equal(identityHelpers.mtrRouteServiceCode("秋兽聚巴士|QFP Bus||1A>秋叶原"), "1A");
assert.equal(identityHelpers.mtrRouteServiceCode("秋兽聚巴士|QFP Bus||12X>滨港"), "12X");
assert.equal(identityHelpers.mtrRouteName("秋兽聚巴士|QFP Bus||1A>秋叶原"), "秋兽聚巴士 1A");
assert.equal(identityHelpers.mtrRouteName("秋兽聚巴士|QFP Bus||1A>辽阳"), "秋兽聚巴士 1A",
  "opposite directions of QFP 1A must share one logical line identity");
assert.equal(identityHelpers.mtrRouteCategory("秋兽聚巴士 1A", "NORMAL"), "bus");
assert.equal(identityHelpers.mtrRouteCategory("林闫2号线", "NORMAL"), "metro");
assert.equal(identityHelpers.mtrRouteCategory("城际L6线", "HIGH_SPEED"), "highSpeed");
assert.equal(identityHelpers.mtrRouteCategory("QFP Bus 1A", "LIGHT_RAIL"), "bus",
  "strong bus-name evidence must override a light-rail type marker");
assert.equal(identityHelpers.mtrRouteCategory("Airport LRT", "LIGHT_RAIL"), "metro");
assert.equal(identityHelpers.mtrPreferenceMultiplier("bus", "default"), 1);
assert.equal(identityHelpers.mtrPreferenceMultiplier("bus", "bus"), 0.18);
assert.equal(identityHelpers.mtrPreferenceMultiplier("metro", "bus"), 1.4,
  "a preference must not prohibit other transport categories");
assert.equal(identityHelpers.mtrPreferenceBoardingPenalty("bus", "bus"), 0);
assert.equal(identityHelpers.mtrPreferenceBoardingPenalty("metro", "bus"), 480,
  "boarding a non-preferred category must remain possible but carry a strong priority penalty");
assert.deepEqual(["bus", "metro", "highSpeed"].map(identityHelpers.mtrRouteGradeMultiplier),
  [1.3, 1, 0.75], "default route grade must rank bus below metro and high-speed rail");
const pointA = { position: { x: 0, z: 0 } }, pointB = { position: { x: 100, z: 0 } };
assert(identityHelpers.mtrEstimatedTravelCost(pointA, pointB, "highSpeed", "HIGH_SPEED", "default")
  < identityHelpers.mtrEstimatedTravelCost(pointA, pointB, "metro", "NORMAL", "default"),
  "default planning must account for distance and route-level estimated speed");
assert(Number.isFinite(identityHelpers.mtrEstimatedTravelCost(pointA, pointB, "metro", "NORMAL", "bus")),
  "non-preferred route types must remain usable in mixed journeys");
const platformA = { position: { x: 0, y: 64, z: 0 } };
const platformB = { position: { x: 40, y: 64, z: 0 } };
const platformAbove = { position: { x: 0, y: 74, z: 0 } };
assert.equal(identityHelpers.mtrEstimatedTransferCost(platformA, platformA, 20), 28,
  "same-platform transfers must combine base movement with detected wait time");
assert.equal(identityHelpers.mtrEstimatedTransferCost(platformA, platformB, 20), 38,
  "horizontal platform distance must be converted to walking time");
assert.equal(identityHelpers.mtrEstimatedTransferCost(platformA, platformAbove, 20), 45.5,
  "vertical platform separation must carry an additional floor-change penalty");
assert.equal(identityHelpers.mtrEstimatedTransferCost(null, null, 20), 45,
  "missing platform coordinates must use the fixed walking fallback plus detected wait");
const arrivalsByPlatform = new Map([
  ["P1", { upcomingArrivals: [
    { routeId: "R1", arrivalMillis: 110000 },
    { routeId: "R1", arrivalMillis: 140000 }
  ] }]
]);
assert.equal(identityHelpers.mtrDetectedWaitSeconds("P1", "R1", 100000, arrivalsByPlatform), 10);
assert.equal(identityHelpers.mtrDetectedWaitSeconds("P1", "R1", 111000, arrivalsByPlatform), 29,
  "transfer planning must select the first train after the predicted platform arrival time");
assert.equal(identityHelpers.mtrDetectedWaitSeconds("missing", "missing", 100000, new Map()), 0,
  "missing schedules must stay unknown rather than falling back to a fixed category wait");
assert(page.includes("path.mtrPlatformIds") && page.includes("arrivalPlatformId"),
  "route planning must preserve platform IDs from each MTR stop through the search state");
assert(page.includes('class="mtr-leg-platform"') && page.includes("boardingPlatformId"),
  "each itinerary leg must identify the platform where the passenger should wait");

const navigationEdgesSource = page.slice(page.indexOf("function mtrPathNavigationEdges"),
  page.indexOf("function planMtrNavigation"));
const mtrPathNavigationEdges = new Function(`${navigationEdgesSource}; return mtrPathNavigationEdges;`)();
const loopRoute = { key: "loop", name: "Loop", color: "#fff", routeType: "NORMAL" };
const repeatedLoop = [station("A"), station("B"), station("C"), station("B"), station("A")];
repeatedLoop.mtrCircularState = "NONE";
const repeatedEdges = mtrPathNavigationEdges(loopRoute, repeatedLoop, 0, "metro");
assert.deepEqual(repeatedEdges.filter(edge => edge.from === "B").map(edge => [edge.fromStopIndex, edge.toStopIndex]),
  [[1, 2], [3, 4]], "repeated loop stations must retain separate stop occurrences and directions");
const implicitLoop = [station("A"), station("B"), station("C")];
implicitLoop.mtrCircularState = "CLOCKWISE";
assert.deepEqual(mtrPathNavigationEdges(loopRoute, implicitLoop, 0, "metro").map(edge => `${edge.from}>${edge.to}`),
  ["A>B", "B>C", "C>A"], "MTR circular routes without a repeated first stop must receive a closing edge");
assert(page.includes("current.stopIndex !== edge.fromStopIndex")
  && page.includes("stopIndex: edge.toStopIndex"),
  "an onboard loop search state must continue from the exact stop occurrence instead of merging duplicates");

const renderPathsSource = page.slice(page.indexOf("function mtrRouteRenderPaths"), page.indexOf("function drawMtrNetwork"));
const mtrRouteRenderPaths = new Function("mtrPathFits", `${renderPathsSource}; return mtrRouteRenderPaths;`)(mtrPathFits);
const expressRoute = { key: "line", displayPaths: [allStops], paths: [allStops, express, branch] };
assert.deepEqual(mtrRouteRenderPaths(expressRoute, { activePathIndexes: { line: [1] } }), [allStops],
  "express navigation must keep rendering the all-stop route geometry");
assert.deepEqual(mtrRouteRenderPaths(expressRoute, { activePathIndexes: { line: [2] } }), [allStops, branch],
  "a selected branch absent from the all-stop geometry must be added for navigation");

const schematicSource = page.slice(page.indexOf("function mtrSchematicPath"), page.indexOf("function traceMtrSchematicSegment"));
const mtrSchematicPath = new Function(`${schematicSource}; return mtrSchematicPath;`)();
const schematicA = { id: "A", position: { x: 0, z: 0 } };
const schematicB = { id: "B", position: { x: 10, z: 4 } };
assert.deepEqual(mtrSchematicPath(schematicA, schematicB), [{ x: 0, z: 0 }, { x: 4, z: 4 }, { x: 10, z: 4 }],
  "a geographic segment must become a 45-degree plus horizontal schematic line");
assert.deepEqual(mtrSchematicPath(schematicB, schematicA).slice().reverse(), mtrSchematicPath(schematicA, schematicB),
  "opposite directions must reuse exactly the same schematic geometry");

const visibilitySource = page.slice(page.indexOf("function mtrVisibleRoutes"), page.indexOf("function drawMtrNetwork"));
const mtrVisibleRoutes = new Function(`${visibilitySource}; return mtrVisibleRoutes;`)();
const visibilityRoutes = [
  { key: "hs", routeType: "HIGH_SPEED" },
  { key: "normal-used", routeType: "NORMAL" },
  { key: "normal-unused", routeType: "NORMAL" },
  { key: "light-unused", routeType: "LIGHT_RAIL" }
];
assert.deepEqual(mtrVisibleRoutes(visibilityRoutes, new Set(), false).map(route => route.key), ["hs"],
  "before planning, only high-speed routes may be visible");
assert.deepEqual(mtrVisibleRoutes(visibilityRoutes, new Set(["normal-used"]), true).map(route => route.key),
  ["hs", "normal-used"], "navigation must not reveal unrelated normal or light-rail routes");
assert.deepEqual(mtrVisibleRoutes([...visibilityRoutes].reverse(), new Set(["normal-used"]), true).map(route => route.key),
  ["hs", "normal-used"], "active routes must render after gray unrelated routes at overlaps");

console.log("MTR map layer checks passed");
