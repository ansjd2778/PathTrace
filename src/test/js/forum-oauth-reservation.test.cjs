const fs = require("node:fs");
const assert = require("node:assert/strict");

const config = fs.readFileSync("src/main/java/path/tracing/client/ForumOAuthConfig.java", "utf8");
const server = fs.readFileSync("src/main/java/path/tracing/client/PathTracingWebServer.java", "utf8");
const editor = fs.readFileSync("src/main/resources/webroot/path-editor.js", "utf8");

assert(config.includes("https://www.docraft.cn/oauth2/authorize")
  && config.includes("https://www.docraft.cn/api/oauth2/token")
  && config.includes("https://www.docraft.cn/api/me"),
  "DoCraft XenForo endpoints must be reserved centrally");
assert(config.includes("PATHTRACING_PUBLIC_BASE_URL")
  && config.includes("PATHTRACING_XENFORO_CLIENT_ID")
  && config.includes("PATHTRACING_XENFORO_CLIENT_SECRET")
  && config.includes("PATHTRACING_XENFORO_LOGIN_URL"),
  "production OAuth must be enabled using runtime server settings");
assert(!config.includes('addProperty("clientSecret"'),
  "the OAuth secret must never be exposed by the public configuration API");
assert(server.includes('"/auth/forum/config"') && server.includes("ForumOAuthConfig.publicConfig()"),
  "the web editor must be able to discover deployment-time OAuth availability");
assert(editor.includes('apiFetch("/api/auth/forum/config")')
  && editor.includes("forumConfig.enabled") && editor.includes("window.location.assign(forumConfig.loginUrl)"),
  "the forum login button must enable itself automatically after server deployment");

console.log("forum OAuth reservation checks passed");
