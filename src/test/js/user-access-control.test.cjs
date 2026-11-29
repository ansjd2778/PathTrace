const fs = require("node:fs");
const assert = require("node:assert/strict");

const server = fs.readFileSync("src/main/java/path/tracing/client/PathTracingWebServer.java", "utf8");
const users = fs.readFileSync("src/main/java/path/tracing/client/WebUserManager.java", "utf8");
const loader = fs.readFileSync("src/main/java/path/tracing/client/RoadDataLoader.java", "utf8");
const editor = fs.readFileSync("src/main/resources/webroot/path-editor.js", "utf8");
const navigation = fs.readFileSync("src/main/resources/webroot/map-navigation.html", "utf8");
const audit = fs.readFileSync("src/main/java/path/tracing/client/WebAuditLog.java", "utf8");

assert(users.includes("SameSite=Strict"), "authentication cookies must be protected against cross-site requests");
assert(server.includes("user.admin || ownsSlot(user, slot, owner)"), "save listing must isolate private drafts by stable owner identity");
assert(users.includes('FORUM_PROVIDER = "xenforo"') && users.includes("createForumSession"),
  "sessions must reserve XenForo's stable user id as the forum identity subject");
assert(!users.includes("PBKDF2") && !users.includes("passwordHash") && !users.includes("inviteCounter"),
  "the mod must not retain a local password or invitation account store");
assert(!server.includes('"/auth/login"') && !server.includes('"/auth/register"')
  && !server.includes('"/auth/password"') && !server.includes('"/auth/invites"'),
  "local login, registration, password and invitation APIs must not exist");
assert(server.includes('slotObj.addProperty("ownerIdentity", user.identityKey())'),
  "new drafts must not use a renameable display name as their ownership key");
assert(server.includes("需要管理员权限"), "approval operations must enforce administrator role server-side");
assert(server.includes('String submissionStatus = user.admin ? "APPROVED" : "PENDING"'),
  "administrator uploads must auto-approve while ordinary uploads remain pending");
assert(server.includes('"/auth/audit"') && server.includes("current == null || !current.admin"),
  "audit log API must enforce administrator access server-side");
assert(audit.includes("audit-log.jsonl") && audit.includes("StandardOpenOption.APPEND"),
  "audit records must be persisted as an append-only action log");
assert(editor.includes('document.querySelectorAll(".admin-only")') && editor.includes("element.hidden = !currentUser?.admin"),
  "ordinary users must not see administrator UI");
assert(editor.includes('button.textContent = "审批中..."') && editor.includes("result.error"),
  "approval actions must prevent duplicate clicks and display server errors");
assert(editor.includes("审批成功，存档已发布") && editor.includes("其他玩家现在可以看到该存档"),
  "successful approvals must provide visible feedback inside the approval pane");
const approvalBlock = editor.slice(editor.indexOf("async function renderApprovals"), editor.indexOf("async function requireLogin"));
assert(!approvalBlock.includes("管理员邀请码") && !approvalBlock.includes("showInvitesBtn"),
  "administrator invitations must not remain inside the approval pane");
assert(!editor.includes("initInviteSettings") && !editor.includes("changePasswordBtn")
  && !editor.includes('authRequest("/api/auth/login"') && !editor.includes('authRequest("/api/auth/register"'),
  "the editor must not expose local account controls");
assert(server.includes("只能审批待审核版本"), "published or archived versions must not be approvable again");
assert(server.includes("private static synchronized void handleSaveSlotsApi"),
  "save upload and approval must be serialized to prevent duplicate public versions");
assert(server.includes("缺少存档 ID"), "delete without a save id must return a client error instead of throwing");
assert(loader.includes('!"APPROVED".equals(doc.get("status").getAsString())'), "game map must ignore unapproved uploads");
assert((navigation.match(/\/api\/saves\?scope=public/g) || []).length >= 2,
  "navigation page must only import public approved saves");
assert(editor.includes("TEST ONLY: remove this button and endpoint before production use"),
  "temporary skip-login backdoor must be explicitly marked for removal");

// CB-07 / GATE-01：论坛 OAuth 回调路由必须存在且调用 createForumSession；回退管理员受开关控制
assert(server.includes("/auth/oauth/callback") && server.includes("createForumSession"),
  "forum oauth callback route must exist and call createForumSession");
assert(server.includes("auth.allowLegacyAdmin"),
  "legacy admin fallback must be gated by auth.allowLegacyAdmin");

// CB-08 / GATE-03：同源校验必须解析 X-Forwarded-Host 并与 proxy.allowedHosts 白名单比对
assert(server.includes('"X-Forwarded-Host"') && server.includes("proxy.allowedHosts"),
  "isTrustedOrigin must read X-Forwarded-Host and compare against proxy.allowedHosts");

console.log("user access-control regression checks passed");
