const fs = require("node:fs");
const assert = require("node:assert/strict");

const client = fs.readFileSync("src/main/java/path/tracing/client/ClientScanDataManager.java", "utf8");
const server = fs.readFileSync("src/main/java/path/tracing/scan/PathTracingScan.java", "utf8");

assert(!client.includes("SAME_LAYER_REFRESH_MS = 5000"),
  "the HUD must not request and resend the same layer every five seconds");
assert(client.includes("completedRequest.get() == activeRequest.get()"),
  "completed layer requests must remain cached while the player stays in the same area");
assert(server.includes("SCAN_COLUMNS_PER_TICK"),
  "loaded chunks must be scanned with a per-tick work budget");
assert(!server.includes("scanner.tickScan(overworld)"),
  "the legacy full-chunk background scanner must not run on the server thread");

console.log("scan performance regression checks passed");
