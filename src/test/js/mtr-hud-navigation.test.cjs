const fs = require("node:fs");
const assert = require("node:assert/strict");

const data = fs.readFileSync("src/main/java/path/tracing/client/MtrNavigationData.java", "utf8");
const hud = fs.readFileSync("src/main/java/path/tracing/client/NavHudRenderer.java", "utf8");
const keys = fs.readFileSync("src/main/java/path/tracing/client/ModKeyBindings.java", "utf8");
const client = fs.readFileSync("src/main/java/path/tracing/client/PathTracingClient.java", "utf8");
const page = fs.readFileSync("src/main/resources/webroot/map-navigation.html", "utf8");

assert(keys.includes("GLFW.GLFW_KEY_GRAVE_ACCENT") && keys.includes("NavHudRenderer.toggleDisplayMode()"),
  "the key left of 1 must toggle map and railway itinerary modes");
assert(hud.includes("if (railwayPanelMode)") && hud.includes("renderRailwayPanel(ps, client);")
  && hud.indexOf("renderRailwayPanel(ps, client);") < hud.indexOf("Player p = client.player"),
  "railway mode must replace the map before its background and player arrow render");
assert(hud.includes("0xFFFDFDFD") && hud.includes('String idle = "无目标"')
  && hud.includes("Math.min(240") && hud.includes("getGuiScaledHeight() * 0.75F")
  && hud.includes("availablePanelHeight / contentHeight"),
  "the railway panel must be wider, fit its content uniformly, and stay within three quarters of the screen");
assert(hud.includes("Math.min(2, view.legs.size())")
  && hud.includes("legIndex < visibleLegCount"),
  "the panel must keep only the current and next railway legs below the fixed action banner");
assert(hud.includes('new TextComponent("您的位置")') && hud.includes("markerBetweenAfter")
  && hud.includes("int stationGap = 26") && hud.includes("fillSmoothCircle")
  && hud.includes("4.5F, stationColor") && hud.includes("2.5F, 0xFFFFFFFF")
  && hud.includes("solidHalfWidth"),
  "the compact stop list must use longer connections and clear station/player markers");
assert(hud.includes("fillRoundedRect") && hud.includes("0xFF2563EB") && hud.includes("view.instruction")
  && data.includes('transferInstruction = "从 " + previousPlatform + " 到 " + nextPlatform')
  && data.includes('instruction = "请返回 "'),
  "the blue action banner must explain riding, transfers, and returning to the required station");
assert(data.includes("currentLegIndex++") && data.includes("clear();")
  && data.includes("visibleLegs.add"),
  "arrived legs must be removed and the final destination must end railway navigation");
assert(data.includes('return remaining > 0 ? "已进站')
  && data.includes('platform.getAsJsonArray("upcomingArrivals")'),
  "arrival text must use live train dwell state and MTR platform schedules");
assert(data.includes("playerRiding") && data.includes("lastStationId")
  && data.includes("nextStationId"),
  "onboard progress must use the player's train and its last/next stations");
assert(data.includes("fromIndex + 1 < current.stationIds.size()")
  && data.includes("markerBetweenAfter = toIndex - 1"),
  "the onboard marker must survive a temporarily missing endpoint from MTR train data");
assert(data.includes("thisIndex <= currentProgressIndex")
  && data.includes("betweenFrom = thisStationId")
  && data.includes("betweenTo = nextStationId"),
  "after reaching B, stale MTR last/this fields must be interpreted as the B-to-C segment");
assert(data.includes("betweenProgress(snapshot") && data.includes("fromDistance / total")
  && data.includes("Math.max(trackedBetweenProgress, detectedProgress)")
  && hud.includes("stationGap * leg.markerBetweenProgress"),
  "the onboard arrow must move continuously toward the next station without going backwards");
assert(data.includes("ridingCurrentRoute && stoppedAtStation && atStationId.equals(current.to)")
  && data.includes("!plan.legs.get(currentLegIndex).routeId.equals(ridingRoute)"),
  "a leg must remain visible until its own train has actually stopped at the final platform");
assert(hud.includes("passedBoundary") && hud.includes("stationIndex < passedBoundary"),
  "passed stations and connecting segments must gray consistently while moving and while stopped");
assert(keys.includes("GLFW.GLFW_KEY_LEFT_ALT") && keys.includes("MtrNavigationData.clear()")
  && keys.includes("NavRouteData.clear()"),
  "left Alt must end both railway and road navigation");
assert(client.includes("MtrNavigationData.init()"), "railway progress tracking must start with the client");
assert(page.includes('getElementById("mtrPlanBtn").addEventListener("dblclick", pushMtrNavigationPreview)'),
  "double-clicking the green railway arrow must push the current plan to the game");

console.log("MTR game HUD navigation checks passed");
