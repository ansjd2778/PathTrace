const fs = require("node:fs");
const assert = require("node:assert/strict");

const settings = fs.readFileSync("src/main/java/path/tracing/client/HudVisibilitySettings.java", "utf8");
const client = fs.readFileSync("src/main/java/path/tracing/client/PathTracingClient.java", "utf8");
const nav = fs.readFileSync("src/main/java/path/tracing/client/NavHudRenderer.java", "utf8");
const points = fs.readFileSync("src/main/java/path/tracing/client/ScanMapHudRenderer.java", "utf8");

assert(settings.includes('"hud-visibility.json"'), "F7/F8 visibility must use a dedicated persistent config");
assert(settings.includes("boolean navHudVisible = true") && settings.includes("boolean pointHudVisible = true"),
  "both HUDs must be visible on first launch");
assert(settings.includes("ATOMIC_MOVE"), "HUD visibility config writes must not leave a partial file");
assert(client.indexOf("HudVisibilitySettings.initialize()") < client.indexOf("NavHudRenderer.init()"),
  "saved visibility must load before HUD callbacks are registered");
assert(nav.includes("HudVisibilitySettings.setNavHudVisible(visible)"), "F7 changes must be persisted");
assert(points.includes("HudVisibilitySettings.setPointHudVisible(visible)"), "F8 changes must be persisted");

console.log("HUD visibility persistence checks passed");
