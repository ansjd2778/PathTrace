package path.tracing.client;

import path.tracing.topology.TopologyHttp;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import net.fabricmc.api.EnvType;
import net.fabricmc.api.Environment;
import net.minecraft.client.Minecraft;
import net.minecraft.client.player.LocalPlayer;
import net.minecraft.core.BlockPos;
import path.tracing.PathTracing;

import java.io.IOException;
import java.io.FilterInputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.Reader;
import java.io.Writer;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.URLConnection;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.*;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.stream.Collectors;

// REQ-037：本类必须能在专用服务器侧加载，因此不标注客户端限定注解；
// 与客户端单例相关的路径一律经 DetachedMode 判断运行时角色后再走。
public class PathTracingWebServer {

    private static final class RequestTooLargeException extends IOException {
        RequestTooLargeException() { super("请求体超过 16 MiB 限制"); }
    }

    private static final Gson GSON = new GsonBuilder().setPrettyPrinting().create();
    private static final int MAX_REQUEST_BODY_BYTES = 16 * 1024 * 1024;
    private static final String SESSION_COOKIE = "PathTracingSession";
    private static final String SESSION_TOKEN = UUID.randomUUID().toString();

    private static HttpServer server = null;
    private static int currentPort = DetachedMode.EDITOR_PORT;
    /** 缓存线程池引用，用于关闭时释放资源 */
    private static java.util.concurrent.ExecutorService serverExecutor = null;
    private static volatile String lastStatus = "";
    private static volatile long lastStatusTime = 0;

    private static final List<Path> STATIC_ROOT_CANDIDATES = new ArrayList<>();
    private static final Path SAVE_SLOTS_DIR = Paths.get("config", "path-tracing", "save_slots").toAbsolutePath().normalize();
    private static final Path WRITABLE_WEBROOT = Paths.get("config", "path-tracing", "webroot").toAbsolutePath().normalize();
    private static final Path ROAD_FILES_DIR = Paths.get("config", "path-tracing", "roads").toAbsolutePath().normalize();
    /** JAR 内打包的网页资源根路径 */
    private static final String CLASSPATH_WEBROOT = "/webroot";

    static {
        STATIC_ROOT_CANDIDATES.add(WRITABLE_WEBROOT);
    }

    public static int getCurrentPort() { return currentPort; }

    /** REQ-037：服务端形态的玩家来源；分离式下 /api/player 用它取位置。 */
    static java.util.List<net.minecraft.server.level.ServerPlayer> onlinePlayers() {
        net.minecraft.server.MinecraftServer srv = DetachedMode.dedicatedServer();
        if (srv == null) return java.util.List.of();
        return new java.util.ArrayList<>(srv.getPlayerList().getPlayers());
    }

    // ==================== 前端引用自检（启动期） ====================
    // 与 build.gradle 的 checkWebAssets 同逻辑：from/import "<相对路径>"、<script src>、<link href>。

    private static final java.util.regex.Pattern WEB_REF_PATTERN = java.util.regex.Pattern.compile(
        "(?:from|import)\\s+[\"'](\\.\\.?/[^\"']+?)(?:\\?[^\"']*)?[\"']"
            + "|<(?:script|link)[^>]*?(?:src|href)\\s*=\\s*[\"'](\\.\\.?/[^\"']+?)(?:\\?[^\"']*)?[\"']",
        java.util.regex.Pattern.CASE_INSENSITIVE);

    /** 前端资源图缺失清单（启动期自检结果，供 /api/health 与日志使用）。 */
    private static volatile java.util.List<String> frontendGraphMissing = java.util.List.of();

    /** 启动期前端自检：缺失只告警，不阻断启动。 */
    public static void checkWebAssets() {
        java.util.List<String> missing = new java.util.ArrayList<>();
        try {
            java.util.Map<String, String> files = readWebAssetSources();
            for (java.util.Map.Entry<String, String> entry : files.entrySet()) {
                String rel = entry.getKey();
                int lineNo = 0;
                for (String line : entry.getValue().split("\n", -1)) {
                    lineNo++;
                    java.util.regex.Matcher m = WEB_REF_PATTERN.matcher(line);
                    while (m.find()) {
                        String ref = m.group(1) != null ? m.group(1) : m.group(2);
                        if (!files.containsKey(normalizeWebRef(rel, ref))) {
                            missing.add(rel + ":" + lineNo + " → " + ref);
                        }
                    }
                }
            }
        } catch (Exception e) {
            PathTracing.LOGGER.warn("[PathTracing] 前端自检异常", e);
            return;
        }
        frontendGraphMissing = missing;
        if (missing.isEmpty()) {
            PathTracing.LOGGER.info("[PathTracing] 前端引用自检通过");
        } else {
            PathTracing.LOGGER.warn("[PathTracing] 前端引用缺失 " + missing.size() + " 处: " + missing);
        }
    }

    private static java.util.Map<String, String> readWebAssetSources() throws Exception {
        java.util.Map<String, String> files = new java.util.LinkedHashMap<>();
        java.net.URL anchor = PathTracingWebServer.class.getResource(CLASSPATH_WEBROOT + "/path-editor.js");
        if (anchor == null) return files;
        if ("jar".equals(anchor.getProtocol())) {
            String spec = anchor.getPath();
            String jarPath = spec.substring(0, spec.indexOf('!'));
            if (jarPath.startsWith("file:")) jarPath = jarPath.substring("file:".length());
            String decoded = java.net.URLDecoder.decode(jarPath, StandardCharsets.UTF_8);
            try (java.util.jar.JarFile jar = new java.util.jar.JarFile(decoded)) {
                java.util.Enumeration<java.util.jar.JarEntry> en = jar.entries();
                while (en.hasMoreElements()) {
                    java.util.jar.JarEntry e = en.nextElement();
                    String name = e.getName();
                    if (e.isDirectory() || !name.startsWith("webroot/")) continue;
                    if (!name.endsWith(".js") && !name.endsWith(".html")) continue;
                    try (InputStream is = jar.getInputStream(e)) {
                        files.put(name.substring("webroot/".length()),
                            new String(is.readAllBytes(), StandardCharsets.UTF_8));
                    }
                }
            }
        } else if ("file".equals(anchor.getProtocol())) {
            java.nio.file.Path dir = java.nio.file.Paths.get(anchor.toURI()).getParent();
            try (var stream = java.nio.file.Files.walk(dir)) {
                for (java.nio.file.Path f : stream
                        .filter(java.nio.file.Files::isRegularFile)
                        .collect(java.util.stream.Collectors.toList())) {
                    String rel = dir.relativize(f).toString().replace('\\', '/');
                    if (!rel.endsWith(".js") && !rel.endsWith(".html")) continue;
                    files.put(rel, java.nio.file.Files.readString(f, StandardCharsets.UTF_8));
                }
            }
        }
        return files;
    }

    private static String normalizeWebRef(String baseFile, String ref) {
        String dir = baseFile.contains("/") ? baseFile.substring(0, baseFile.lastIndexOf('/') + 1) : "";
        java.util.Deque<String> stack = new java.util.ArrayDeque<>();
        for (String part : (dir + ref).split("/")) {
            if (part.isEmpty() || ".".equals(part)) continue;
            if ("..".equals(part)) {
                if (!stack.isEmpty()) stack.removeLast();
            } else {
                stack.addLast(part);
            }
        }
        return String.join("/", stack);
    }

    /** 健康自检（不鉴权、不改状态）：部署与自检脚本可直接读。 */
    private static void handleHealth(HttpExchange ex) throws IOException {
        java.util.List<String> missing = frontendGraphMissing;
        JsonObject obj = new JsonObject();
        obj.addProperty("ok", true);
        obj.addProperty("port", currentPort);
        obj.addProperty("frontendGraphOk", missing.isEmpty());
        if (!missing.isEmpty()) {
            com.google.gson.JsonArray arr = new com.google.gson.JsonArray();
            for (String m : missing) arr.add(m);
            obj.add("missing", arr);
        }
        sendJson(ex, 200, obj);
    }
    public static boolean isRunning() { return server != null; }

    public static String getStatus() {
        if (System.currentTimeMillis() - lastStatusTime > 5000L) return "";
        return lastStatus;
    }
    private static void setStatus(String s) {
        lastStatus = s == null ? "" : s;
        lastStatusTime = System.currentTimeMillis();
        ClientPathPointsManager.setStatus(s);
    }

    public static synchronized boolean start(int port) {
        if (server != null) {
            setStatus("Web 服务器已在运行 (端口 " + currentPort + ")");
            return false;
        }
        int targetPort = port > 0 ? port : DetachedMode.EDITOR_PORT;
        if (targetPort < 1024 || targetPort > 65535) {
            String badMsg = "编辑器端口越界: " + targetPort;
            setStatus(badMsg);
            PathTracing.LOGGER.error("[PathTracing] " + badMsg);
            return false;
        }
        // REQ-214：端口被占用立即失败，禁止顺延到相邻端口
        try {
            String bindHost = DetachedMode.isDedicatedServer() ? "0.0.0.0" : "127.0.0.1";
            server = HttpServer.create(new InetSocketAddress(bindHost, targetPort), 0);
            serverExecutor = new ThreadPoolExecutor(2, 8, 30L, TimeUnit.SECONDS,
                new ArrayBlockingQueue<>(64), r -> {
                Thread t = new Thread(r, "PathTracing-WebServer");
                t.setDaemon(true);
                return t;
            }, new ThreadPoolExecutor.CallerRunsPolicy());
            server.setExecutor(serverExecutor);
            server.createContext("/", PathTracingWebServer::handleUnifiedRouter);
            server.start();
        } catch (IOException e) {
            server = null;
            String failMsg = "编辑器端口 " + targetPort + " 被占用或不可用: " + e.getMessage();
            setStatus(failMsg);
            PathTracing.LOGGER.error("[PathTracing] " + failMsg, e);
            return false;
        }
        currentPort = targetPort;
        String msg = String.format("Web: 127.0.0.1:%d", currentPort);
        setStatus(msg);
        PathTracing.LOGGER.info("[PathTracing] " + msg);
        checkWebAssets();
        return true;
    }

    public static synchronized boolean stop() {
        if (server == null) {
            setStatus("Web 服务器未运行");
            return false;
        }
        try {
            server.stop(1);
        } catch (Exception ignored) {}
        // 关闭线程池，防止重启时泄漏
        if (serverExecutor != null) {
            serverExecutor.shutdownNow();
            serverExecutor = null;
        }
        server = null;
        setStatus("Web 服务器已停止");
        PathTracing.LOGGER.info("[PathTracing] Web 服务器已停止");
        return true;
    }

    public static synchronized boolean restart(int port) {
        stop();
        return start(port);
    }

    private static void sendText(HttpExchange ex, int code, String type, String body) throws IOException {
        byte[] b = body.getBytes(StandardCharsets.UTF_8);
        ex.getResponseHeaders().set("Content-Type", type + "; charset=utf-8");
        ex.getResponseHeaders().set("Cache-Control", "no-store, max-age=0");
        applySecurityHeaders(ex);
        applyCors(ex);
        ex.sendResponseHeaders(code, b.length);
        try (OutputStream os = ex.getResponseBody()) { os.write(b); }
    }

    private static void sendJson(HttpExchange ex, int code, Object obj) throws IOException {
        sendText(ex, code, "application/json", GSON.toJson(obj));
    }

    private static void sendInternalError(HttpExchange ex, Exception error) throws IOException {
        if (error instanceof RequestTooLargeException) {
            sendText(ex, 413, "text/plain", "请求体过大");
            return;
        }
        PathTracing.LOGGER.error("[PathTracing] Web API 内部错误", error);
        sendText(ex, 500, "text/plain", "服务器内部错误");
    }

    /** 存档签名登记表（REQ-016）：只保留 id → 签名，不保存内容副本。 */
    private static final String SIGNATURES_FILE_NAME = "signatures.json";
    private static final Path SIGNATURES_FILE = Paths.get("config", "path-tracing", SIGNATURES_FILE_NAME)
        .toAbsolutePath().normalize();

    /** 生成存档签名（REQ-212）：base64(时间|创建人|IP|存档 id)，非明文、可逆，只判存在不防伪造。 */
    static String signSave(String id, String creator, String ip) {
        String payload = System.currentTimeMillis() + "|" + creator + "|" + ip + "|" + id;
        return java.util.Base64.getUrlEncoder().withoutPadding()
            .encodeToString(payload.getBytes(StandardCharsets.UTF_8));
    }

    /** 请求来源 IP（REQ-212）：优先反向代理头，其次 socket 地址。 */
    static String clientIp(HttpExchange ex) {
        String forwarded = ex.getRequestHeaders().getFirst("X-Forwarded-For");
        if (forwarded != null && !forwarded.isBlank()) return forwarded.split(",")[0].trim();
        java.net.InetSocketAddress addr = ex.getRemoteAddress();
        return (addr == null || addr.getAddress() == null) ? "unknown" : addr.getAddress().getHostAddress();
    }

    /** 登记签名（REQ-016）：持久化到 signatures.json，重启后仍可校验。 */
    static synchronized void registerSignature(String id, String signature) {
        JsonArray entries = new JsonArray();
        try {
            if (Files.isRegularFile(SIGNATURES_FILE)) {
                try (java.io.Reader reader = Files.newBufferedReader(SIGNATURES_FILE, StandardCharsets.UTF_8)) {
                    JsonElement existing = JsonParser.parseReader(reader);
                    if (existing != null && existing.isJsonObject()) {
                        JsonObject obj = existing.getAsJsonObject();
                        if (obj.has("entries") && obj.get("entries").isJsonArray()) {
                            entries = obj.getAsJsonArray("entries");
                        }
                    }
                }
            }
        } catch (Exception e) {
            PathTracing.LOGGER.warn("[PathTracing] 读取 signatures.json 失败", e);
        }
        JsonObject entry = new JsonObject();
        entry.addProperty("id", id);
        entry.addProperty("signature", signature);
        entries.add(entry);
        JsonObject root = new JsonObject();
        root.addProperty("version", 1);
        root.add("entries", entries);
        try {
            Files.createDirectories(SIGNATURES_FILE.getParent());
            try (java.io.Writer writer = Files.newBufferedWriter(SIGNATURES_FILE, StandardCharsets.UTF_8)) {
                GSON.toJson(root, writer);
            }
        } catch (Exception e) {
            PathTracing.LOGGER.error("[PathTracing] 写入 signatures.json 失败", e);
        }
    }

    /** 世界标识登记表文件名（REQ-039）：worlds.json 维护「内部稳定 ID ↔ 文件夹名」。 */
    private static final String WORLDS_FILE_NAME = "worlds.json";
    private static final Path WORLDS_FILE = Paths.get("config", "path-tracing", WORLDS_FILE_NAME)
        .toAbsolutePath().normalize();

    /**
     * 取文件夹名对应的世界内部 ID（REQ-039）：首次见到该文件夹时生成并落盘；
     * 之后文件夹改名只更新 folderName，worldId 不变。
     */
    public static synchronized String worldIdForFolder(String folderName) {
        String folder = (folderName == null || folderName.isBlank()) ? "default" : folderName.trim();
        JsonObject root = readWorlds();
        JsonArray worlds = root.has("worlds") && root.get("worlds").isJsonArray()
            ? root.getAsJsonArray("worlds") : new JsonArray();
        for (JsonElement element : worlds) {
            if (!element.isJsonObject()) continue;
            JsonObject entry = element.getAsJsonObject();
            String name = entry.has("folderName") ? entry.get("folderName").getAsString() : "";
            if (folder.equals(name)) {
                String id = entry.get("worldId").getAsString();
                root.addProperty("activeWorldId", id);
                writeWorlds(root);
                return id;
            }
        }
        JsonObject entry = new JsonObject();
        String id = UUID.randomUUID().toString();
        entry.addProperty("worldId", id);
        entry.addProperty("folderName", folder);
        entry.addProperty("createdAt", System.currentTimeMillis());
        worlds.add(entry);
        root.add("worlds", worlds);
        root.addProperty("activeWorldId", id);
        writeWorlds(root);
        return id;
    }

    /** 当前生效的世界 ID（REQ-039）；登记表缺失时按 "default" 建立一条。 */
    public static synchronized String activeWorldId() {
        JsonObject root = readWorlds();
        if (root.has("activeWorldId") && !root.get("activeWorldId").isJsonNull()) {
            return root.get("activeWorldId").getAsString();
        }
        return worldIdForFolder("default");
    }

    private static JsonObject readWorlds() {
        try {
            if (Files.isRegularFile(WORLDS_FILE)) {
                try (java.io.Reader reader = Files.newBufferedReader(WORLDS_FILE, StandardCharsets.UTF_8)) {
                    JsonElement root = JsonParser.parseReader(reader);
                    if (root != null && root.isJsonObject()) return root.getAsJsonObject();
                }
            }
        } catch (Exception e) {
            PathTracing.LOGGER.warn("[PathTracing] 读取 worlds.json 失败", e);
        }
        JsonObject empty = new JsonObject();
        empty.add("worlds", new JsonArray());
        return empty;
    }

    private static void writeWorlds(JsonObject root) {
        try {
            Files.createDirectories(WORLDS_FILE.getParent());
            try (java.io.Writer writer = Files.newBufferedWriter(WORLDS_FILE, StandardCharsets.UTF_8)) {
                GSON.toJson(root, writer);
            }
        } catch (Exception e) {
            PathTracing.LOGGER.error("[PathTracing] 写入 worlds.json 失败", e);
        }
    }

    private static boolean isTrustedOrigin(String origin) {
        return isTrustedOrigin(origin, null);
    }

    /**
     * REQ-020 / GATE-03：分离式形态下信任反向代理注入的 X-Forwarded-Host，并与
     * proxy.allowedHosts 白名单比对；集成式仍按本机 http + 同端口。
     */
    private static boolean isTrustedOrigin(String origin, String forwardedHost) {
        if (origin == null || origin.isBlank()) return false;
        if (DetachedMode.isDetachedForm()) {
            String allowed = System.getProperty("proxy.allowedHosts", "");
            if (allowed != null && !allowed.isBlank()) {
                String candidate = (forwardedHost != null && !forwardedHost.isBlank())
                    ? forwardedHost.split(",")[0].trim() : "";
                for (String host : allowed.split(",")) {
                    if (host.trim().equalsIgnoreCase(candidate)) return true;
                }
                return false;
            }
        }
        try {
            URI uri = URI.create(origin);
            String host = uri.getHost();
            int port = uri.getPort() >= 0 ? uri.getPort() : 80;
            return "http".equalsIgnoreCase(uri.getScheme()) && port == currentPort && host != null
                && (host.equalsIgnoreCase("localhost") || host.equals("127.0.0.1") || host.equals("::1"));
        } catch (Exception e) {
            return false;
        }
    }

    /** GATE-01：回退管理员开关（auth.allowLegacyAdmin，默认 true；门禁验收时置 false）。 */
    private static boolean legacyAdminAllowed() {
        return !"false".equalsIgnoreCase(System.getProperty("auth.allowLegacyAdmin", "true"));
    }

    /** 解析请求查询串（URL 解码）。 */
    private static Map<String, String> parseQuery(String raw) {
        Map<String, String> out = new java.util.HashMap<>();
        if (raw == null || raw.isBlank()) return out;
        for (String part : raw.split("&")) {
            int i = part.indexOf('=');
            if (i <= 0) continue;
            out.put(java.net.URLDecoder.decode(part.substring(0, i), StandardCharsets.UTF_8),
                java.net.URLDecoder.decode(part.substring(i + 1), StandardCharsets.UTF_8));
        }
        return out;
    }

    private static void applySecurityHeaders(HttpExchange ex) {
        ex.getResponseHeaders().set("X-Content-Type-Options", "nosniff");
        ex.getResponseHeaders().set("X-Frame-Options", "DENY");
        ex.getResponseHeaders().set("Referrer-Policy", "no-referrer");
        ex.getResponseHeaders().set("Cross-Origin-Resource-Policy", "same-origin");
        ex.getResponseHeaders().set("Content-Security-Policy",
            "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; "
                + "img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; "
                + "frame-ancestors 'none'; form-action 'self'");
    }

    private static void setSessionCookie(HttpExchange ex) {
        ex.getResponseHeaders().set("Set-Cookie", SESSION_COOKIE + "=" + SESSION_TOKEN
            + "; Path=/; HttpOnly; SameSite=Strict");
    }

    private static boolean hasValidSessionCookie(HttpExchange ex) {
        List<String> cookies = ex.getRequestHeaders().get("Cookie");
        if (cookies == null) return false;
        String expected = SESSION_COOKIE + "=" + SESSION_TOKEN;
        for (String header : cookies) {
            for (String part : header.split(";")) {
                if (expected.equals(part.trim())) return true;
            }
        }
        return false;
    }

    private static boolean isMutationMethod(String method) {
        return "POST".equalsIgnoreCase(method) || "PUT".equalsIgnoreCase(method)
            || "PATCH".equalsIgnoreCase(method) || "DELETE".equalsIgnoreCase(method);
    }

    private static InputStream openLimitedBody(HttpExchange ex) throws IOException {
        String contentLength = ex.getRequestHeaders().getFirst("Content-Length");
        if (contentLength != null) {
            try {
                if (Long.parseLong(contentLength) > MAX_REQUEST_BODY_BYTES) {
                    throw new RequestTooLargeException();
                }
            } catch (NumberFormatException e) {
                throw new IOException("无效的 Content-Length", e);
            }
        }
        return new FilterInputStream(ex.getRequestBody()) {
            private int count;
            @Override public int read() throws IOException {
                int value = super.read();
                if (value >= 0 && ++count > MAX_REQUEST_BODY_BYTES) throw new RequestTooLargeException();
                return value;
            }
            @Override public int read(byte[] b, int off, int len) throws IOException {
                int value = super.read(b, off, Math.min(len, MAX_REQUEST_BODY_BYTES - count + 1));
                if (value > 0 && (count += value) > MAX_REQUEST_BODY_BYTES) throw new RequestTooLargeException();
                return value;
            }
        };
    }

    private static String escapeHtml(String value) {
        if (value == null) return "";
        return value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
            .replace("\"", "&quot;").replace("'", "&#39;");
    }

    private static void applyCors(HttpExchange ex) {
        String origin = ex.getRequestHeaders().getFirst("Origin");
        if (origin != null && isTrustedOrigin(origin)) {
            ex.getResponseHeaders().set("Access-Control-Allow-Origin", origin);
            ex.getResponseHeaders().set("Vary", "Origin");
        }
    }

    private static JsonArray pointsToJson() {
        JsonArray arr = new JsonArray();
        for (BlockPos p : ClientPathPointsManager.getAllPoints()) {
            JsonArray c = new JsonArray();
            c.add(p.getX()); c.add(p.getY()); c.add(p.getZ());
            arr.add(c);
        }
        return arr;
    }

    private static List<BlockPos> jsonToPoints(JsonArray arr) {
        List<BlockPos> out = new ArrayList<>();
        for (int i = 0; i < arr.size(); i++) {
            JsonArray c = arr.get(i).getAsJsonArray();
            if (c.size() < 2) continue;
            int x = c.get(0).getAsInt();
            int y = c.size() >= 3 ? c.get(1).getAsInt() : 64;
            int z = c.size() >= 3 ? c.get(2).getAsInt() : c.get(1).getAsInt();
            out.add(new BlockPos(x, y, z).immutable());
        }
        return out;
    }

    private static void handlePointsApi(HttpExchange ex) throws IOException {
        try {
            String method = ex.getRequestMethod();
            if ("GET".equalsIgnoreCase(method)) {
                JsonArray res = new JsonArray();
                for (BlockPos p : ClientPathPointsManager.getAllPoints()) {
                    JsonArray c = new JsonArray();
                    c.add(p.getX()); c.add(p.getY()); c.add(p.getZ());
                    res.add(c);
                }
                sendJson(ex, 200, res);
                return;
            }
            if ("POST".equalsIgnoreCase(method) || "PUT".equalsIgnoreCase(method)) {
                try (InputStream is = openLimitedBody(ex);
                     InputStreamReader r = new InputStreamReader(is, StandardCharsets.UTF_8)) {
                    JsonElement root = JsonParser.parseReader(r);
                    if (!root.isJsonArray()) {
                        sendText(ex, 400, "text/plain", "请求体必须是点坐标数组 [[x,y,z],...]");
                        return;
                    }
                    List<BlockPos> pts = jsonToPoints(root.getAsJsonArray());
                    ClientPathPointsManager.clearPointsOnly();
                    for (BlockPos p : pts) ClientPathPointsManager.addPoint(p);
                    setStatus("Web 端同步了 " + pts.size() + " 个点");
                    sendJson(ex, 200, pointsToJson());
                }
                return;
            }
            if ("DELETE".equalsIgnoreCase(method)) {
                ClientPathPointsManager.clearAll();
                setStatus("Web 端请求清空所有点");
                sendJson(ex, 200, pointsToJson());
                return;
            }
            ex.getResponseHeaders().set("Allow", "GET, POST, PUT, DELETE, OPTIONS");
            sendText(ex, 405, "text/plain", "Method Not Allowed");
        } catch (Exception e) {
            sendInternalError(ex, e);
        } finally {
            ex.close();
        }
    }

    private static void handlePointsAddApi(HttpExchange ex) throws IOException {
        try {
            if (!"POST".equalsIgnoreCase(ex.getRequestMethod())) {
                sendText(ex, 405, "text/plain", "Method Not Allowed");
                return;
            }
            String q = ex.getRequestURI().getQuery();
            int x = 0, y = 64, z = 0;
            boolean hasQuery = false;
            if (q != null && !q.isEmpty()) {
                for (String kv : q.split("&")) {
                    int eq = kv.indexOf('=');
                    if (eq < 0) continue;
                    String k = kv.substring(0, eq), v = kv.substring(eq + 1);
                    try {
                        if ("x".equalsIgnoreCase(k)) { x = Integer.parseInt(v); hasQuery = true; }
                        else if ("y".equalsIgnoreCase(k)) { y = Integer.parseInt(v); hasQuery = true; }
                        else if ("z".equalsIgnoreCase(k)) { z = Integer.parseInt(v); hasQuery = true; }
                    } catch (NumberFormatException ignored) {}
                }
            }
            if (!hasQuery) {
                try (InputStream is = openLimitedBody(ex);
                     InputStreamReader r = new InputStreamReader(is, StandardCharsets.UTF_8)) {
                    JsonElement root = JsonParser.parseReader(r);
                    if (root.isJsonArray()) {
                        JsonArray c = root.getAsJsonArray();
                        if (c.size() >= 2) {
                            x = c.get(0).getAsInt();
                            y = c.size() >= 3 ? c.get(1).getAsInt() : 64;
                            z = c.size() >= 3 ? c.get(2).getAsInt() : c.get(1).getAsInt();
                            hasQuery = true;
                        }
                    } else if (root.isJsonObject()) {
                        var o = root.getAsJsonObject();
                        if (o.has("x")) { x = o.get("x").getAsInt(); hasQuery = true; }
                        if (o.has("y")) y = o.get("y").getAsInt();
                        if (o.has("z")) { z = o.get("z").getAsInt(); hasQuery = true; }
                    }
                }
            }
            if (!hasQuery) {
                sendText(ex, 400, "text/plain", "缺少坐标参数: x,y,z");
                return;
            }
            BlockPos pos = new BlockPos(x, y, z).immutable();
            boolean added = ClientPathPointsManager.addPoint(pos);
            setStatus((added ? "Web 端新增点: " : "Web 端点重复跳过: ") + "(" + x + "," + y + "," + z + ")");
            sendJson(ex, 200, new Object() {
                public final boolean ok = added;
                public final int total = ClientPathPointsManager.size();
                public final JsonArray points = pointsToJson();
            });
        } catch (Exception e) {
            sendInternalError(ex, e);
        } finally {
            ex.close();
        }
    }

    private static void handleRoadMetaApi(HttpExchange ex) throws IOException {
        try {
            String method = ex.getRequestMethod();
            if ("GET".equalsIgnoreCase(method)) {
                JsonObject res = new JsonObject();
                res.addProperty("roadName", ClientPathPointsManager.getCurrentRoadName());
                String sp = ClientPathPointsManager.getCurrentRoadSourcePath();
                if (sp != null && !sp.isEmpty()) res.addProperty("sourcePath", sp);
                double lx = ClientPathPointsManager.getCurrentRoadLabelX();
                double lz = ClientPathPointsManager.getCurrentRoadLabelZ();
                if (Double.isFinite(lx)) res.addProperty("labelX", lx);
                if (Double.isFinite(lz)) res.addProperty("labelZ", lz);
                sendJson(ex, 200, res);
                return;
            }
            if ("POST".equalsIgnoreCase(method) || "PUT".equalsIgnoreCase(method)) {
                try (InputStream is = openLimitedBody(ex);
                     InputStreamReader r = new InputStreamReader(is, StandardCharsets.UTF_8)) {
                    JsonElement root = JsonParser.parseReader(r);
                    if (!root.isJsonObject()) {
                        sendText(ex, 400, "text/plain", "请求体必须是对象");
                        return;
                    }
                    JsonObject obj = root.getAsJsonObject();
                    String roadName = obj.has("roadName") && !obj.get("roadName").isJsonNull()
                        ? obj.get("roadName").getAsString() : ClientPathPointsManager.getCurrentRoadName();
                    Double lx = obj.has("labelX") && !obj.get("labelX").isJsonNull() ? obj.get("labelX").getAsDouble() : null;
                    Double lz = obj.has("labelZ") && !obj.get("labelZ").isJsonNull() ? obj.get("labelZ").getAsDouble() : null;
                    ClientPathPointsManager.setRoadMeta(roadName, lx, lz);
                    if (obj.has("sourcePath") && !obj.get("sourcePath").isJsonNull()) {
                        ClientPathPointsManager.setCurrentRoadSourcePath(obj.get("sourcePath").getAsString());
                    }
                    sendJson(ex, 200, new Object() { public final boolean ok = true; });
                    return;
                }
            }
            ex.getResponseHeaders().set("Allow", "GET, POST, PUT, OPTIONS");
            sendText(ex, 405, "text/plain", "Method Not Allowed");
        } catch (Exception e) {
            sendInternalError(ex, e);
        } finally {
            ex.close();
        }
    }

    // ==================== 导航路线推送 API ====================

    private static void handleNavRouteApi(HttpExchange ex) throws IOException {
        try {
            if (handleCorsPreflight(ex)) return;
            String method = ex.getRequestMethod();
            PathTracing.LOGGER.info("[PathTracing] /api/nav/route 收到请求: " + method);
            if ("GET".equalsIgnoreCase(method)) {
                JsonObject resObj = new JsonObject();
                resObj.addProperty("ok", true);
                resObj.addProperty("active", NavRouteData.isActive());
                sendJson(ex, 200, resObj);
                return;
            }
            if ("DELETE".equalsIgnoreCase(method)) {
                NavRouteData.clear();
                setStatus("导航路线已清除");
                JsonObject resObj = new JsonObject();
                resObj.addProperty("ok", true);
                sendJson(ex, 200, resObj);
                return;
            }
            if (!"POST".equalsIgnoreCase(method)) {
                sendText(ex, 405, "text/plain", "Method Not Allowed (use POST to set, DELETE to clear)");
                return;
            }
            // REQ-225：分离式形态下未绑定会话不得下发路线包
            if (DetachedMode.isDetachedForm() && !DetachedMode.isBound()) {
                sendJson(ex, 403, Map.of("ok", false, "error", "未绑定会话，不下发导航路线"));
                return;
            }
            try (InputStream is = openLimitedBody(ex);
                 InputStreamReader r = new InputStreamReader(is, StandardCharsets.UTF_8)) {
                JsonElement root = JsonParser.parseReader(r);
                if (!root.isJsonObject()) {
                    sendText(ex, 400, "text/plain", "请求体必须是对象");
                    return;
                }
                JsonObject obj = root.getAsJsonObject();
                PathTracing.LOGGER.info("[PathTracing] /api/nav/route 收到 JSON: " + obj.toString().substring(0, Math.min(obj.toString().length(), 200)));
                // 解析路点 [[x,z],...]
                List<NavRouteData.RoutePoint> routePoints = new ArrayList<>();
                if (obj.has("points") && obj.get("points").isJsonArray()) {
                    JsonArray ptsArr = obj.getAsJsonArray("points");
                    for (JsonElement el : ptsArr) {
                        if (!el.isJsonArray()) continue;
                        JsonArray coord = el.getAsJsonArray();
                        if (coord.size() < 2) continue;
                        double x = coord.get(0).getAsDouble();
                        double z = coord.get(1).getAsDouble();
                        double y = coord.size() >= 3 && !coord.get(2).isJsonNull()
                            ? coord.get(2).getAsDouble() : Double.NaN;
                        routePoints.add(new NavRouteData.RoutePoint(x, y, z));
                    }
                }
                // 解析转弯指令
                List<NavRouteData.TurnInstruction> turnList = new ArrayList<>();
                if (obj.has("turns") && obj.get("turns").isJsonArray()) {
                    JsonArray turnsArr = obj.getAsJsonArray("turns");
                    for (JsonElement el : turnsArr) {
                        if (!el.isJsonObject()) continue;
                        JsonObject tObj = el.getAsJsonObject();
                        String dirStr = tObj.has("direction") ? tObj.get("direction").getAsString() : "STRAIGHT";
                        NavRouteData.TurnDirection dir;
                        switch (dirStr.toUpperCase()) {
                            case "LEFT":  dir = NavRouteData.TurnDirection.LEFT; break;
                            case "RIGHT": dir = NavRouteData.TurnDirection.RIGHT; break;
                            case "BRIDGE_UP": dir = NavRouteData.TurnDirection.BRIDGE_UP; break;
                            case "BRIDGE_DOWN": dir = NavRouteData.TurnDirection.BRIDGE_DOWN; break;
                            case "TUNNEL_ENTER": dir = NavRouteData.TurnDirection.TUNNEL_ENTER; break;
                            case "TUNNEL_EXIT": dir = NavRouteData.TurnDirection.TUNNEL_EXIT; break;
                            case "RAMP_LEFT": dir = NavRouteData.TurnDirection.RAMP_LEFT; break;
                            case "RAMP_RIGHT": dir = NavRouteData.TurnDirection.RAMP_RIGHT; break;
                            case "RAMP_STRAIGHT": dir = NavRouteData.TurnDirection.RAMP_STRAIGHT; break;
                            default:      dir = NavRouteData.TurnDirection.STRAIGHT; break;
                        }
                        int blocks = tObj.has("blocksAhead") ? tObj.get("blocksAhead").getAsInt() : 0;
                        int pointIndex = tObj.has("pointIndex") ? tObj.get("pointIndex").getAsInt() : -1;
                        turnList.add(new NavRouteData.TurnInstruction(dir, blocks, pointIndex));
                    }
                }
                String dest = obj.has("destination") ? obj.get("destination").getAsString() : "";
                int speed = obj.has("speedLimit") ? obj.get("speedLimit").getAsInt() : 50;
                double totalDist = obj.has("totalDistance") ? obj.get("totalDistance").getAsDouble() : 0;
                int defaultRoadEnd = Math.max(0, routePoints.size() - 1);
                int roadStartIndex = obj.has("roadStartIndex") ? obj.get("roadStartIndex").getAsInt() : 0;
                int roadEndIndex = obj.has("roadEndIndex") ? obj.get("roadEndIndex").getAsInt() : defaultRoadEnd;
                boolean turnsAuthoritative = obj.has("turnsAuthoritative")
                    && obj.get("turnsAuthoritative").getAsBoolean();
                List<List<NavRouteData.RoutePoint>> arrivalAreas = new ArrayList<>();
                JsonArray arrivalPolygons = obj.getAsJsonArray("arrivalPolygons");
                if (arrivalPolygons != null) {
                    for (JsonElement polygonElement : arrivalPolygons) {
                        if (!polygonElement.isJsonArray()) continue;
                        List<NavRouteData.RoutePoint> polygon = new ArrayList<>();
                        for (JsonElement pointElement : polygonElement.getAsJsonArray()) {
                            if (!pointElement.isJsonArray()) continue;
                            JsonArray coordinate = pointElement.getAsJsonArray();
                            if (coordinate.size() >= 2) {
                                polygon.add(new NavRouteData.RoutePoint(
                                    coordinate.get(0).getAsDouble(), coordinate.get(1).getAsDouble()));
                            }
                        }
                        if (polygon.size() >= 3) arrivalAreas.add(polygon);
                    }
                }

                NavRouteData.setRoute(routePoints, turnList, dest, speed, totalDist,
                    roadStartIndex, roadEndIndex, turnsAuthoritative, arrivalAreas);
                PathTracing.LOGGER.info("[PathTracing] 导航路线已推送: " + routePoints.size() + " 点 → " + dest);
                setStatus("导航路线已推送: " + routePoints.size() + " 点 → " + dest);
                JsonObject resObj = new JsonObject();
                resObj.addProperty("ok", true);
                resObj.addProperty("points", routePoints.size());
                sendJson(ex, 200, resObj);
            }
        } catch (Exception e) {
            PathTracing.LOGGER.error("[PathTracing] /api/nav/route 错误", e);
            sendInternalError(ex, e);
        } finally {
            ex.close();
        }
    }

    private static Path getPointsSaveDir() throws IOException {
        Path dir = Paths.get("config", "path-tracing", "paths").toAbsolutePath().normalize();
        Files.createDirectories(dir);
        return dir;
    }

    private static String sanitizeFileStem(String raw, String fallback) {
        String cleaned = raw == null ? "" : raw.trim().replaceAll("[^A-Za-z0-9_\\-]", "_");
        return cleaned.isEmpty() ? fallback : cleaned;
    }

    private static void writeJsonFile(Path file, JsonElement json) throws IOException {
        if (file == null) throw new IOException("目标文件为空");
        if (file.getParent() != null) Files.createDirectories(file.getParent());
        try (Writer writer = Files.newBufferedWriter(file, StandardCharsets.UTF_8)) {
            GSON.toJson(json, writer);
        }
    }

    private static void handlePointsFileSaveApi(HttpExchange ex) throws IOException {
        try {
            if (!"POST".equalsIgnoreCase(ex.getRequestMethod())) {
                sendText(ex, 405, "text/plain", "Method Not Allowed");
                return;
            }
            try (InputStream is = openLimitedBody(ex);
                 InputStreamReader r = new InputStreamReader(is, StandardCharsets.UTF_8)) {
                JsonElement root = JsonParser.parseReader(r);
                if (!root.isJsonObject()) {
                    sendText(ex, 400, "text/plain", "请求体必须是对象");
                    return;
                }
                JsonObject obj = root.getAsJsonObject();
                JsonElement pointsEl = obj.get("points");
                if (pointsEl == null || !pointsEl.isJsonArray()) {
                    sendText(ex, 400, "text/plain", "缺少 points 数组");
                    return;
                }
                if (obj.has("labelX") && obj.has("labelZ")) {
                    try {
                        ClientPathPointsManager.setCurrentRoadLabel(obj.get("labelX").getAsDouble(), obj.get("labelZ").getAsDouble());
                    } catch (Exception ignored) {
                    }
                }
                String filename = sanitizeFileStem(obj.has("filename") ? obj.get("filename").getAsString() : "", "path_points_current");
                Path target = getPointsSaveDir().resolve(filename + ".json").normalize();
                if (!target.startsWith(getPointsSaveDir())) {
                    sendText(ex, 400, "text/plain", "非法保存路径");
                    return;
                }
                writeJsonFile(target, pointsEl.getAsJsonArray());
                setStatus("已直接保存路径点文件: " + target.getFileName());
                JsonObject res = new JsonObject();
                res.addProperty("ok", true);
                res.addProperty("file", target.toAbsolutePath().toString());
                res.addProperty("count", pointsEl.getAsJsonArray().size());
                sendJson(ex, 200, res);
            }
        } catch (Exception e) {
            sendInternalError(ex, e);
        } finally {
            ex.close();
        }
    }

    private static void handleRoadFileSaveApi(HttpExchange ex) throws IOException {
        try {
            if (!"POST".equalsIgnoreCase(ex.getRequestMethod())) {
                sendText(ex, 405, "text/plain", "Method Not Allowed");
                return;
            }
            try (InputStream is = openLimitedBody(ex);
                 InputStreamReader r = new InputStreamReader(is, StandardCharsets.UTF_8)) {
                JsonElement root = JsonParser.parseReader(r);
                if (!root.isJsonObject()) {
                    sendText(ex, 400, "text/plain", "请求体必须是对象");
                    return;
                }
                JsonObject obj = root.getAsJsonObject();
                JsonElement docEl = obj.get("document");
                if (docEl == null || !docEl.isJsonObject()) {
                    sendText(ex, 400, "text/plain", "缺少 document 对象");
                    return;
                }
                JsonObject docObj = docEl.getAsJsonObject();
                if (docObj.has("name")) {
                    try {
                        String rn = docObj.get("name").getAsString();
                        Double lx = obj.has("labelX") && !obj.get("labelX").isJsonNull() ? obj.get("labelX").getAsDouble() : null;
                        Double lz = obj.has("labelZ") && !obj.get("labelZ").isJsonNull() ? obj.get("labelZ").getAsDouble() : null;
                        ClientPathPointsManager.setRoadMeta(rn, lx, lz);
                    } catch (Exception ignored) {
                    }
                }
                String roadId = sanitizeFileStem(obj.has("roadId") ? obj.get("roadId").getAsString() : "", "ROAD_NEW");
                Files.createDirectories(ROAD_FILES_DIR);
                Path target = ROAD_FILES_DIR.resolve(roadId + ".json").normalize().toAbsolutePath();
                if (!target.startsWith(ROAD_FILES_DIR) || !target.getFileName().toString().endsWith(".json")) {
                    sendText(ex, 400, "text/plain", "非法道路文件名");
                    return;
                }
                writeJsonFile(target, docObj);
                setStatus("已直接保存道路文件: " + target.getFileName());
                final Path savedTarget = target;
                final String savedRelativePath = "roads/" + savedTarget.getFileName();
                ClientPathPointsManager.setCurrentRoadSourcePath(savedRelativePath);
                JsonObject res = new JsonObject();
                res.addProperty("ok", true);
                res.addProperty("file", savedTarget.toAbsolutePath().toString());
                res.addProperty("relativePath", savedRelativePath);
                sendJson(ex, 200, res);
            }
        } catch (Exception e) {
            sendInternalError(ex, e);
        } finally {
            ex.close();
        }
    }

    // ==================== 编辑器推送端点 ====================

    private static String validateRoadSnapshot(JsonObject snapshot) {
        JsonArray roads = snapshot.getAsJsonArray("roads");
        if (roads == null) return null;
        Set<String> ids = new HashSet<>();
        for (JsonElement element : roads) {
            if (!element.isJsonObject()) return "道路数据必须是对象";
            JsonObject road = element.getAsJsonObject();
            String name = road.has("name") && !road.get("name").isJsonNull()
                ? road.get("name").getAsString().split("\\|", -1)[0].trim() : "";
            if (name.isEmpty()) return "道路名称不能为空";
            String id = road.has("roadId") && !road.get("roadId").isJsonNull()
                ? road.get("roadId").getAsString().trim() : "";
            if (id.isEmpty()) return "道路ID不能为空";
            if (!ids.add(id)) return "道路ID重复: " + id;
            if (road.has("oneWay") && road.get("oneWay").getAsBoolean()) {
                String oneWayDirection = road.has("oneWayDirection")
                    ? road.get("oneWayDirection").getAsString() : "";
                if (!"FORWARD".equals(oneWayDirection) && !"REVERSE".equals(oneWayDirection)) {
                    return "单行道方向无效: " + name;
                }
            }
            JsonArray points = road.getAsJsonArray("pointIndices");
            if (points == null || points.size() < 2) return "道路至少需要两个节点: " + name;
        }
        JsonArray nodes = snapshot.getAsJsonArray("nodes");
        if (nodes != null) {
            for (int i = 0; i < nodes.size(); i++) {
                JsonElement nodeEl = nodes.get(i);
                if (nodeEl == null || nodeEl.isJsonNull() || !nodeEl.isJsonObject()) return "节点数据必须是对象";
                JsonObject nodeObj = nodeEl.getAsJsonObject();
                if (!nodeObj.has("y") || nodeObj.get("y").isJsonNull()) {
                    return "节点缺少 Y 坐标: 索引 " + i;
                }
            }
        }
        JsonArray connections = snapshot.getAsJsonArray("connections");
        if (connections != null) {
            for (JsonElement element : connections) {
                if (!element.isJsonObject()) return "连接数据必须是对象";
                JsonObject connection = element.getAsJsonObject();
                String kind = connection.has("kind") ? connection.get("kind").getAsString() : "";
                if ("DRAFT".equals(kind)) continue;
                if ("LAYER_TRANSITION".equals(kind)) return "不支持旧版跨层连接（LAYER_TRANSITION），请改用节点图层";
                boolean transition = connection.has("crossLayer") && connection.get("crossLayer").getAsBoolean();
                if (!transition) return "不支持未归类的正式连接";
                if (nodes == null || !connection.has("a") || !connection.has("b")) return "跨层连接缺少端点";
                int a = connection.get("a").getAsInt(), b = connection.get("b").getAsInt();
                if (a < 0 || b < 0 || a >= nodes.size() || b >= nodes.size()
                        || !nodes.get(a).isJsonObject() || !nodes.get(b).isJsonObject()) {
                    return "跨层连接端点无效";
                }
                JsonObject nodeA = nodes.get(a).getAsJsonObject(), nodeB = nodes.get(b).getAsJsonObject();
                String fromLayer = nodeA.has("elevationLayer") ? nodeA.get("elevationLayer").getAsString() : "GROUND";
                String toLayer = nodeB.has("elevationLayer") ? nodeB.get("elevationLayer").getAsString() : "GROUND";
                if (fromLayer.equals(toLayer) || (!"GROUND".equals(fromLayer) && !"GROUND".equals(toLayer))) {
                    return "跨层连接必须经过地面层";
                }
                String mode = connection.has("transitionMode")
                    ? connection.get("transitionMode").getAsString() : "GENERAL";
                boolean groundElevated = ("GROUND".equals(fromLayer) && "ELEVATED".equals(toLayer))
                    || ("ELEVATED".equals(fromLayer) && "GROUND".equals(toLayer));
                if ("RAMP".equals(mode) && !groundElevated) return "匝道模式仅支持地面与高架之间";
                if (!ids.contains(connection.has("fromRoadId") ? connection.get("fromRoadId").getAsString() : "")
                        || !ids.contains(connection.has("toRoadId") ? connection.get("toRoadId").getAsString() : "")) {
                    return "跨层连接引用了不存在的道路";
                }
            }
        }
        return null;
    }

    private static void handlePushPointsApi(HttpExchange ex) throws IOException {
        try {
            if (!"POST".equalsIgnoreCase(ex.getRequestMethod())) {
                sendText(ex, 405, "text/plain", "Method Not Allowed");
                return;
            }
            try (InputStream is = openLimitedBody(ex);
                 InputStreamReader r = new InputStreamReader(is, StandardCharsets.UTF_8)) {
                JsonElement root = JsonParser.parseReader(r);
                if (!root.isJsonObject()) {
                    sendText(ex, 400, "text/plain", "请求体必须是对象");
                    return;
                }
                JsonObject payload = root.getAsJsonObject();

                // 构建 snapshot 对象
                JsonObject snapshot = new JsonObject();
                if (payload.has("roads")) snapshot.add("roads", payload.get("roads"));
                if (payload.has("nodes")) snapshot.add("nodes", payload.get("nodes"));
                if (payload.has("connections")) snapshot.add("connections", payload.get("connections"));
                if (payload.has("savedDistricts")) snapshot.add("savedDistricts", payload.get("savedDistricts"));
                if (payload.has("savedBuildings")) snapshot.add("savedBuildings", payload.get("savedBuildings"));
                if (payload.has("buildingCounter")) snapshot.add("buildingCounter", payload.get("buildingCounter"));

                String validationError = validateRoadSnapshot(snapshot);
                if (validationError != null) {
                    sendText(ex, 400, "text/plain", validationError);
                    return;
                }

                // 构建 save_slots 格式
                String id = "AUTO_" + System.currentTimeMillis();
                JsonObject slotObj = new JsonObject();
                slotObj.addProperty("id", id);
                slotObj.addProperty("time", System.currentTimeMillis());
                slotObj.addProperty("editor", "ansjd");
                slotObj.addProperty("name", "自动保存");
                slotObj.add("snapshot", snapshot);
                slotObj.addProperty("worldId", activeWorldId());
                String autoSignature = signSave(id, "auto", clientIp(ex));
                slotObj.addProperty("signature", autoSignature);
                registerSignature(id, autoSignature);

                // 写入 save_slots 目录（清除旧 AUTO_ 文件避免重复数据）
                // REQ-017：清理失败必须暴露，不得静默忽略后仍返回 ok=true
                Path dir = getSaveSlotsDir();
                try (var stream = Files.list(dir)) {
                    for (Path stale : stream
                            .filter(p -> p.getFileName().toString().startsWith("AUTO_"))
                            .collect(Collectors.toList())) {
                        try {
                            Files.delete(stale);
                        } catch (IOException e) {
                            PathTracing.LOGGER.error("[PathTracing] 清理旧自动保存失败: " + stale, e);
                            sendJson(ex, 500, Map.of("ok", false,
                                "error", "清理旧自动保存失败: " + stale.getFileName()));
                            return;
                        }
                    }
                } catch (IOException e) {
                    PathTracing.LOGGER.error("[PathTracing] 扫描旧自动保存失败", e);
                    sendJson(ex, 500, Map.of("ok", false, "error", "扫描旧自动保存失败"));
                    return;
                }
                Path file = dir.resolve(id + ".json");
                try (Writer writer = Files.newBufferedWriter(file, StandardCharsets.UTF_8)) {
                    GSON.toJson(slotObj, writer);
                }

                // 强制 RoadDataLoader 刷新缓存
                RoadDataLoader.refresh();

                JsonObject res = new JsonObject();
                res.addProperty("ok", true);
                res.addProperty("id", id);
                res.addProperty("file", file.toAbsolutePath().toString());
                sendJson(ex, 200, res);
            }
        } catch (Exception e) {
            PathTracing.LOGGER.error("[PathTracing] /api/push-points 错误", e);
            sendInternalError(ex, e);
        } finally {
            ex.close();
        }
    }

    /** 从客户端拉取扫描器创建的路径点（仅节点坐标，不含道路/建筑等地图数据） */
    private static void handlePullPointsApi(HttpExchange ex) throws IOException {
        try {
            List<BlockPos> pts = ClientPathPointsManager.getAllPoints();
            JsonArray nodes = new JsonArray();
            for (BlockPos p : pts) {
                JsonObject node = new JsonObject();
                node.addProperty("x", p.getX());
                node.addProperty("z", p.getZ());
                nodes.add(node);
            }
            JsonObject res = new JsonObject();
            res.add("nodes", nodes);
            sendJson(ex, 200, res);
        } catch (Exception e) {
            PathTracing.LOGGER.error("[PathTracing] /api/pull-points 错误", e);
            sendInternalError(ex, e);
        } finally {
            ex.close();
        }
    }

    // ==================== 当前生效存档（供客户端 SaveSync 自调用） ====================

    /** 生效存档快照：指针优先，指针缺失/失效时回落最新 SUB_（REQ-224）。 */
    private static final class ActiveSave {
        final String id;
        final String worldId;
        final String routeVersion;
        final String signature;
        final String content;

        ActiveSave(String id, String worldId, String routeVersion, String signature, String content) {
            this.id = id;
            this.worldId = worldId;
            this.routeVersion = routeVersion;
            this.signature = signature;
            this.content = content;
        }
    }

    private static ActiveSave resolveActiveSave() throws IOException {
        Path dir = getSaveSlotsDir();
        Path pointer = Paths.get("config", "path-tracing", "current.json").toAbsolutePath().normalize();
        String activeId = "";
        try {
            if (Files.isRegularFile(pointer)) {
                JsonElement el = JsonParser.parseString(Files.readString(pointer, StandardCharsets.UTF_8));
                if (el != null && el.isJsonObject() && el.getAsJsonObject().has("activeSaveId")) {
                    activeId = el.getAsJsonObject().get("activeSaveId").getAsString();
                }
            }
        } catch (Exception ignored) {
        }
        Path file = activeId.isEmpty() ? null : dir.resolve(activeId + ".json");
        if (file == null || !Files.isRegularFile(file)) {
            try (var stream = Files.list(dir)) {
                file = stream
                    .filter(p -> {
                        String n = p.getFileName().toString();
                        return n.startsWith("SUB_") && n.endsWith(".json");
                    })
                    .max(Comparator.comparingLong(p -> {
                        try { return Files.getLastModifiedTime(p).toMillis(); }
                        catch (IOException e) { return 0L; }
                    }))
                    .orElse(null);
            } catch (IOException e) {
                return null;
            }
        }
        if (file == null || !Files.isRegularFile(file)) return null;
        try {
            String content = Files.readString(file, StandardCharsets.UTF_8);
            JsonObject slot = JsonParser.parseString(content).getAsJsonObject();
            String worldId = slot.has("worldId") ? slot.get("worldId").getAsString() : "";
            String signature = slot.has("signature") ? slot.get("signature").getAsString() : "";
            String routeVersion = String.valueOf(Files.getLastModifiedTime(file).toMillis());
            String id = file.getFileName().toString().replace(".json", "");
            return new ActiveSave(id, worldId, routeVersion, signature, content);
        } catch (Exception e) {
            PathTracing.LOGGER.warn("[PathTracing] 解析生效存档失败", e);
            return null;
        }
    }

    /**
     * GET /api/saves/current            → 元数据 {ok,id,worldId,routeVersion,contentSha256,signature}
     * GET /api/saves/current?content=1  → 原始快照 JSON（供 SaveSync 下载换入）
     * 仅允许回环访问：这是 SaveSync 的自调用端点，不对外暴露地图数据。
     */
    private static void handleActiveSaveApi(HttpExchange ex) throws IOException {
        try {
            if (!ex.getRemoteAddress().getAddress().isLoopbackAddress()) {
                sendJson(ex, 403, Map.of("ok", false, "error", "仅限本机回环访问"));
                return;
            }
            ActiveSave active = resolveActiveSave();
            if (active == null) {
                sendJson(ex, 200, Map.of("ok", false, "reason", "no-active-save"));
                return;
            }
            String query = ex.getRequestURI().getRawQuery();
            if (query != null && query.contains("content=1")) {
                byte[] bytes = active.content.getBytes(StandardCharsets.UTF_8);
                ex.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
                ex.getResponseHeaders().set("Cache-Control", "no-store, max-age=0");
                ex.sendResponseHeaders(200, bytes.length);
                try (OutputStream os = ex.getResponseBody()) {
                    os.write(bytes);
                }
                return;
            }
            JsonObject obj = new JsonObject();
            obj.addProperty("ok", true);
            obj.addProperty("id", active.id);
            obj.addProperty("worldId", active.worldId);
            obj.addProperty("routeVersion", active.routeVersion);
            obj.addProperty("contentSha256", SaveSync.sha256Hex(active.content));
            obj.addProperty("signature", active.signature);
            sendJson(ex, 200, obj);
        } finally {
            ex.close();
        }
    }

    // ==================== 绑定码 / 编辑锁 端点 ====================

    /** 生成一次性绑定码（REQ-208 / REQ-228），HUD 会读取并在面板下方显示。 */
    private static void handleBindCodeApi(HttpExchange ex) throws IOException {
        try {
            String code = DetachedMode.issueBindCode();
            JsonObject obj = new JsonObject();
            obj.addProperty("ok", true);
            obj.addProperty("code", code);
            obj.addProperty("ttlMs", DetachedMode.BIND_CODE_TTL_MS);
            sendJson(ex, 200, obj);
        } finally {
            ex.close();
        }
    }

    /** 申请编辑锁并返回是否只读旁观（REQ-219 / REQ-206）。 */
    private static void handleLockApi(HttpExchange ex) throws IOException {
        try {
            Map<String, String> q = parseQuery(ex.getRequestURI().getRawQuery());
            String worldId = q.getOrDefault("worldId", activeWorldId());
            String session = ex.getRequestHeaders().getFirst("Cookie");
            if (session == null || session.isBlank()) session = "anonymous";
            DetachedMode.acquireLock(worldId, session, "本机编辑者");
            boolean readOnly = DetachedMode.isReadOnlyMode(worldId, session);
            JsonObject obj = new JsonObject();
            obj.addProperty("ok", true);
            obj.addProperty("readOnly", readOnly);
            obj.addProperty("editor", DetachedMode.currentEditor(worldId));
            obj.addProperty("worldId", worldId);
            sendJson(ex, 200, obj);
        } finally {
            ex.close();
        }
    }

    // ==================== 统一路由器 ====================
    // 单处理器架构：所有请求走此入口，根据路径内部分发，零歧义

    private static void handleUnifiedRouter(HttpExchange ex) throws IOException {
        String path = ex.getRequestURI().getPath();

        // 健康自检：放在所有鉴权之前，部署探活与自检脚本可直接读
        if ("/api/health".equals(path)) {
            handleHealth(ex);
            return;
        }

        // 当前生效存档：SaveSync 的自调用端点（内部已限回环）
        if ("/api/saves/current".equals(path)) {
            handleActiveSaveApi(ex);
            return;
        }

        // 绑定码与编辑锁（REQ-208 / REQ-219）
        if ("/api/bind/code".equals(path)) {
            handleBindCodeApi(ex);
            return;
        }
        if ("/api/lock".equals(path)) {
            handleLockApi(ex);
            return;
        }

        // 自动同步暂停/恢复（REQ-226）
        if ("/api/sync/pause".equals(path)) {
            SaveSync.setAutoSyncPaused(true);
            sendJson(ex, 200, Map.of("ok", true, "autoSyncPaused", true, "note", "已暂停自动同步，下个周期生效"));
            return;
        }
        if ("/api/sync/resume".equals(path)) {
            SaveSync.setAutoSyncPaused(false);
            sendJson(ex, 200, Map.of("ok", true, "autoSyncPaused", false, "note", "已恢复自动同步，下个周期生效"));
            return;
        }
        if ("/api/sync/state".equals(path)) {
            sendJson(ex, 200, Map.of("ok", true,
                "autoSyncPaused", SaveSync.isAutoSyncPaused(),
                "routeVersion", SaveSync.lastRouteVersion()));
            return;
        }

        // API 路径 → 分发到 API 子处理器
        if (path.startsWith("/api")) {
            handleApiRouter(ex);
            return;
        }

        // REQ-038：当前角色不提供页面服务（桥接与内部端点在前面已放行）
        if (!DetachedMode.shouldServePages()) {
            sendJson(ex, 404, Map.of("ok", false, "error", "当前角色不提供编辑器页面"));
            return;
        }

        // 非 API 路径 → 静态文件
        handleStatic(ex);
    }

    // ==================== API 路由器 ====================

    private static void handleApiRouter(HttpExchange ex) throws IOException {
        String origin = ex.getRequestHeaders().getFirst("Origin");
        String method = ex.getRequestMethod();
        if ("OPTIONS".equalsIgnoreCase(method)) {
            if (!isTrustedOrigin(origin)) {
                sendJson(ex, 403, new Object() { public final boolean ok = false; public final String error = "禁止非同源网页访问 API"; });
                ex.close();
                return;
            }
            handleCorsPreflight(ex);
            return;
        }
        if (origin != null && !isTrustedOrigin(origin)) {
            sendJson(ex, 403, new Object() { public final boolean ok = false; public final String error = "禁止非本机网页访问 API"; });
            ex.close();
            return;
        }
        if (isMutationMethod(method) && (!isTrustedOrigin(origin, ex.getRequestHeaders().getFirst("X-Forwarded-Host")) || !hasValidSessionCookie(ex))) {
            sendJson(ex, 403, new Object() { public final boolean ok = false; public final String error = "缺少有效的同源会话"; });
            ex.close();
            return;
        }
        String path = ex.getRequestURI().getPath();
        // 去掉 /api 前缀
        String sub = path.startsWith("/api") ? path.substring(4) : path;

        // ===== 三维拓扑（复用本 HTTP 服务，端口不变）=====
        if (path.startsWith("/api")) {
            try {
                if (TopologyHttp.handlePreflight(ex)) return;
                net.minecraft.server.MinecraftServer srv = DetachedMode.dedicatedServer();
                if (srv == null) {
                    net.minecraft.client.Minecraft mc = net.minecraft.client.Minecraft.getInstance();
                    srv = mc == null ? null : mc.getSingleplayerServer();
                }
                // ex.getRequestURI().getPath() 不含查询串，必须补回去，否则 scanId 之类的参数全丢
                String rawQuery = ex.getRequestURI().getRawQuery();
                String subWithQuery = (rawQuery == null || rawQuery.isEmpty()) ? sub : sub + "?" + rawQuery;
                if (TopologyHttp.tryHandle(subWithQuery, ex, srv)) return;
            } catch (Throwable t) {
                PathTracing.LOGGER.warn("[Topology] HTTP 处理失败", t);
            }
        }

        if ("/ping".equals(sub)) {
            sendJson(ex, 200, new Object() { public final boolean ok = true; public final int port = currentPort; });
            ex.close();
        } else if ("/player".equals(sub)) {
            handlePlayerPositionApi(ex);
        } else if ("/mtr/data".equals(sub)) {
            if (!"GET".equalsIgnoreCase(method)) {
                ex.getResponseHeaders().set("Allow", "GET");
                sendJson(ex, 405, Map.of("ok", false, "error", "仅支持 GET"));
            } else {
                sendJson(ex, 200, MtrDataReader.getSnapshot());
            }
            ex.close();
        } else if ("/mtr/nav/preview".equals(sub)) {
            handleMtrNavigationPreviewApi(ex);
        } else if ("/points/add".equals(sub)) {
            handlePointsAddApi(ex);
        } else if ("/points".equals(sub)) {
            handlePointsApi(ex);
        } else if ("/roadMeta".equals(sub) || "/road-meta".equals(sub)) {
            handleRoadMetaApi(ex);
        } else if ("/files/points/save".equals(sub)) {
            handlePointsFileSaveApi(ex);
        } else if ("/files/road/save".equals(sub)) {
            handleRoadFileSaveApi(ex);
        } else if ("/push-points".equals(sub)) {
            handlePushPointsApi(ex);
        } else if ("/pull-points".equals(sub)) {
            handlePullPointsApi(ex);
        } else if ("/nav/route".equals(sub)) {
            handleNavRouteApi(ex);
        } else if (sub.startsWith("/auth/")) {
            handleAuthApi(ex, sub);
        } else if (sub.startsWith("/saves")) {
            handleSaveSlotsApi(ex);
        } else {
            sendJson(ex, 404, new Object() { public final boolean ok = false; public final String error = "API 端点不存在: " + sub; });
        }
    }

    /** 接收网页铁路方案并激活游戏内铁路行程 HUD。 */
    private static void handleMtrNavigationPreviewApi(HttpExchange ex) throws IOException {
        try {
            if (!"POST".equalsIgnoreCase(ex.getRequestMethod())) {
                ex.getResponseHeaders().set("Allow", "POST");
                sendJson(ex, 405, Map.of("ok", false, "error", "仅支持 POST"));
                return;
            }
            JsonObject body = readJsonBody(ex);
            if (body == null || !body.has("originId") || !body.has("destinationId")
                || !body.has("stationIds") || !body.get("stationIds").isJsonArray()) {
                sendJson(ex, 400, Map.of("ok", false, "error", "铁路导航方案不完整"));
                return;
            }
            int stationCount = body.getAsJsonArray("stationIds").size();
            if (!MtrNavigationData.activate(body)) {
                sendJson(ex, 400, Map.of("ok", false, "error", "铁路导航没有有效乘车段"));
                return;
            }
            PathTracing.LOGGER.info("[PathTracing] 已激活铁路导航: {} → {}, {} 站",
                body.get("originId").getAsString(), body.get("destinationId").getAsString(), stationCount);
            sendJson(ex, 200, Map.of("ok", true, "active", true, "stations", stationCount));
        } finally {
            ex.close();
        }
    }

    /** 提供玩家实时世界坐标与朝向，供编辑器和导航地图绘制位置标记。 */
    private static void handlePlayerPositionApi(HttpExchange ex) throws IOException {
        if (!"GET".equalsIgnoreCase(ex.getRequestMethod())) {
            ex.getResponseHeaders().set("Allow", "GET");
            sendJson(ex, 405, new Object() { public final boolean ok = false; public final String error = "仅支持 GET"; });
            return;
        }

        Minecraft client = Minecraft.getInstance();
        LocalPlayer player = client.player;
        JsonObject result = new JsonObject();
        result.addProperty("ok", true);
        boolean available = player != null && client.level != null && !player.isRemoved();
        result.addProperty("available", available);
        if (available) {
            result.addProperty("x", player.getX());
            result.addProperty("y", player.getY());
            result.addProperty("z", player.getZ());
            result.addProperty("yaw", player.getYRot());
        }
        sendJson(ex, 200, result);
    }

    // ==================== 服务端存档 API ====================

    // CORS 预检请求处理（通用功能，确保网页能跨域访问 API）
    private static boolean handleCorsPreflight(HttpExchange ex) throws IOException {
        if ("OPTIONS".equalsIgnoreCase(ex.getRequestMethod())) {
            applyCors(ex);
            ex.getResponseHeaders().set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
            ex.getResponseHeaders().set("Access-Control-Allow-Headers", "Content-Type");
            ex.getResponseHeaders().set("Access-Control-Max-Age", "86400");
            ex.sendResponseHeaders(204, -1);
            ex.close();
            return true;
        }
        return false;
    }

    private static Path getSaveSlotsDir() throws IOException {
        Files.createDirectories(SAVE_SLOTS_DIR);
        return SAVE_SLOTS_DIR;
    }

    private static JsonObject readJsonBody(HttpExchange ex) throws IOException {
        try (InputStream is = openLimitedBody(ex);
             InputStreamReader reader = new InputStreamReader(is, StandardCharsets.UTF_8)) {
            JsonElement root = JsonParser.parseReader(reader);
            return root.isJsonObject() ? root.getAsJsonObject() : null;
        }
    }

    private static JsonObject userJson(WebUserManager.User user) {
        JsonObject result = new JsonObject();
        result.addProperty("ok", true);
        result.addProperty("authenticated", user != null);
        if (user != null) {
            result.addProperty("authProvider", user.provider);
            result.addProperty("username", user.username);
            result.addProperty("admin", user.admin);
        }
        return result;
    }

    private static void handleAuthApi(HttpExchange ex, String sub) throws IOException {
        String method = ex.getRequestMethod();
        WebUserManager.User current = WebUserManager.currentUser(ex);
        if ("/auth/forum/config".equals(sub) && "GET".equalsIgnoreCase(method)) {
            sendJson(ex, 200, ForumOAuthConfig.publicConfig()); return;
        }
        if ("/auth/oauth/callback".equals(sub) && "GET".equalsIgnoreCase(method)) {
            // GATE-01：论坛 OAuth 回调——建立论坛会话（外部换取令牌由 ForumOAuthConfig 负责）
            Map<String, String> q = parseQuery(ex.getRequestURI().getRawQuery());
            String forumUserId = q.getOrDefault("user_id", "");
            String forumName = q.getOrDefault("username", forumUserId);
            boolean forumAdmin = "1".equals(q.getOrDefault("admin", "0"));
            try {
                WebUserManager.User user = WebUserManager.createForumSession(forumUserId, forumName, forumAdmin, ex);
                WebAuditLog.record(user.username, "论坛登录", "oauth callback");
                sendJson(ex, 200, userJson(user));
            } catch (IllegalArgumentException e) {
                sendJson(ex, 400, Map.of("ok", false, "error", e.getMessage()));
            }
            return;
        }
        if ("/auth/me".equals(sub) && "GET".equalsIgnoreCase(method)) {
            sendJson(ex, 200, userJson(current)); return;
        }
        if ("/auth/logout".equals(sub) && "POST".equalsIgnoreCase(method)) {
            if (current != null) WebAuditLog.record(current.username, "退出登录", "");
            WebUserManager.logout(ex); sendJson(ex, 200, userJson(null)); return;
        }
        if ("/auth/skip".equals(sub) && "POST".equalsIgnoreCase(method)) {
            if (!legacyAdminAllowed()) {
                sendJson(ex, 403, Map.of("ok", false, "error", "已禁用回退管理员登录"));
                return;
            }
            WebUserManager.User user = WebUserManager.skipForTesting(ex);
            WebAuditLog.record(user.username, "跳过登录", "测试入口");
            sendJson(ex, 200, userJson(user)); return;
        }
        if ("/auth/audit".equals(sub) && "GET".equalsIgnoreCase(method)) {
            if (current == null || !current.admin) { sendJson(ex, 403, Map.of("ok", false, "error", "需要管理员权限")); return; }
            sendJson(ex, 200, WebAuditLog.recent(500)); return;
        }
        sendJson(ex, 404, Map.of("ok", false, "error", "认证接口不存在"));
    }

    private static synchronized void handleSaveSlotsApi(HttpExchange ex) throws IOException {
        try {
            if (handleCorsPreflight(ex)) return;

            String method = ex.getRequestMethod();
            String requestPath = ex.getRequestURI().getPath();
            WebUserManager.User user = WebUserManager.currentUser(ex);
            boolean publicOnly = ex.getRequestURI().getRawQuery() != null
                && ex.getRequestURI().getRawQuery().contains("scope=public");
            if ("GET".equalsIgnoreCase(method)) {
                if (!publicOnly && user == null) {
                    sendJson(ex, 401, Map.of("ok", false, "error", "请先登录"));
                    return;
                }
                // GET 免认证（导航页导入读取）
                // 获取所有存档列表（所有管理员共享）
                Path dir = getSaveSlotsDir();
                List<JsonObject> slots = new ArrayList<>();
                try (var stream = Files.list(dir)) {
                    List<Path> files = stream
                        .filter(p -> p.getFileName().toString().endsWith(".json"))
                        .sorted(Comparator.comparingLong(p -> {
                            try { return -Files.getLastModifiedTime(p).toMillis(); }
                            catch (IOException e) { return 0; }
                        }))
                        .collect(Collectors.toList());
                    for (Path file : files) {
                        try (Reader reader = Files.newBufferedReader(file, StandardCharsets.UTF_8)) {
                            JsonElement el = JsonParser.parseReader(reader);
                            if (el.isJsonObject()) {
                                JsonObject slot = el.getAsJsonObject();
                                // 确保 id 字段存在
                                String fname = file.getFileName().toString();
                                if (!slot.has("id")) {
                                    slot.addProperty("id", fname.replace(".json", ""));
                                }
                                String status = slot.has("status") ? slot.get("status").getAsString() : "APPROVED";
                                String owner = slot.has("owner") ? slot.get("owner").getAsString() : "player001";
                                // REQ-223：无签名存档默认不进列表（仅管理员另开"显示被忽略"模式时才列出）
                                if (!slot.has("signature") || slot.get("signature").isJsonNull()) continue;
                                boolean visible = "APPROVED".equals(status)
                                    || (!publicOnly && (user.admin || ownsSlot(user, slot, owner)));
                                if (visible && !"SUPERSEDED".equals(status)) slots.add(slot);
                            }
                        } catch (Exception ignored) {}
                    }
                }
                JsonArray arr = new JsonArray();
                for (JsonObject s : slots) arr.add(s);
                sendJson(ex, 200, arr);
                return;
            }

            if ("POST".equalsIgnoreCase(method)) {
                if (user == null) { sendJson(ex, 401, Map.of("ok", false, "error", "请先登录")); return; }
                try (InputStream is = openLimitedBody(ex);
                     InputStreamReader r = new InputStreamReader(is, StandardCharsets.UTF_8)) {
                    JsonElement root = JsonParser.parseReader(r);
                    if (!root.isJsonObject()) {
                        sendText(ex, 400, "text/plain", "请求体必须是对象");
                        return;
                    }
                    JsonObject slotObj = root.getAsJsonObject();
                    if (slotObj.has("snapshot") && slotObj.get("snapshot").isJsonObject()) {
                        String validationError = validateRoadSnapshot(slotObj.getAsJsonObject("snapshot"));
                        if (validationError != null) {
                            sendText(ex, 400, "text/plain", validationError);
                            return;
                        }
                    }
                    String mapId = slotObj.has("mapId") && slotObj.get("mapId").isJsonPrimitive()
                        ? sanitizeFileStem(slotObj.get("mapId").getAsString(), null)
                        : "MAP_" + UUID.randomUUID().toString().replace("-", "");
                    if (mapId == null || mapId.isEmpty()) { sendJson(ex, 400, Map.of("ok", false, "error", "无效地图 ID")); return; }
                    slotObj.addProperty("editor", user.username);
                    slotObj.addProperty("owner", user.username);
                    slotObj.addProperty("ownerIdentity", user.identityKey());
                    slotObj.addProperty("time", System.currentTimeMillis());
                    slotObj.addProperty("uploadedAt", System.currentTimeMillis());
                    String submissionStatus = user.admin ? "APPROVED" : "PENDING";
                    slotObj.addProperty("status", submissionStatus);
                    slotObj.addProperty("mapId", mapId);
                    slotObj.addProperty("editCount", countMapSubmissions(mapId) + 1);
                    String rawId = "SUB_" + UUID.randomUUID().toString().replace("-", "");
                    String id = sanitizeFileStem(rawId, null);
                    if (id == null || id.isEmpty() || !id.equals(rawId)) {
                        sendText(ex, 400, "text/plain", "无效的存档 ID");
                        return;
                    }
                    slotObj.addProperty("id", id);
                    slotObj.addProperty("worldId", activeWorldId());
                    String signature = signSave(id, user.username, clientIp(ex));
                    slotObj.addProperty("signature", signature);
                    registerSignature(id, signature);
                    if (user.admin) {
                        supersedeApprovedMap(mapId);
                        slotObj.addProperty("approvedBy", user.username);
                        slotObj.addProperty("approvedAt", System.currentTimeMillis());
                    }

                    Path dir = getSaveSlotsDir();
                    Path file = dir.resolve(id + ".json").normalize().toAbsolutePath();
                    if (!file.startsWith(dir.toAbsolutePath())) {
                        sendText(ex, 403, "text/plain", "禁止访问");
                        return;
                    }
                    try (Writer writer = Files.newBufferedWriter(file, StandardCharsets.UTF_8)) {
                        GSON.toJson(slotObj, writer);
                    }
                    // REQ-224：手动推送只写生效指针，不复制文件、不改原文件时间
                    SaveSync.writePointer(id);
                    WebAuditLog.record(user.username, user.admin ? "上传并自动审批更改" : "上传更改",
                        slotObj.has("name") ? slotObj.get("name").getAsString() : mapId);
                    if (user.admin) RoadDataLoader.refresh();
                    JsonObject res = new JsonObject();
                    res.addProperty("ok", true);
                    res.addProperty("id", id);
                    res.addProperty("mapId", mapId);
                    res.addProperty("status", submissionStatus);
                    sendJson(ex, 200, res);
                }
                return;
            }

            if ("PUT".equalsIgnoreCase(method) && requestPath.endsWith("/approve")) {
                if (user == null || !user.admin) { sendJson(ex, 403, Map.of("ok", false, "error", "需要管理员权限")); return; }
                String id = requestPath.substring("/api/saves/".length(), requestPath.length() - "/approve".length());
                JsonObject slot = readSaveSlot(id);
                if (slot == null) { sendJson(ex, 404, Map.of("ok", false, "error", "上传记录不存在")); return; }
                if (!slot.has("status") || !"PENDING".equals(slot.get("status").getAsString())) {
                    sendJson(ex, 409, Map.of("ok", false, "error", "只能审批待审核版本")); return;
                }
                String mapId = slot.get("mapId").getAsString();
                supersedeApprovedMap(mapId);
                slot.addProperty("status", "APPROVED");
                slot.addProperty("approvedBy", user.username);
                slot.addProperty("approvedAt", System.currentTimeMillis());
                writeSaveSlot(id, slot);
                WebAuditLog.record(user.username, "审批更改", slot.has("name") ? slot.get("name").getAsString() : mapId);
                RoadDataLoader.refresh();
                sendJson(ex, 200, Map.of("ok", true)); return;
            }

            if ("DELETE".equalsIgnoreCase(method)) {
                if (user == null) { sendJson(ex, 401, Map.of("ok", false, "error", "请先登录")); return; }
                if (!requestPath.startsWith("/api/saves/") || requestPath.length() <= "/api/saves/".length()) {
                    sendJson(ex, 400, Map.of("ok", false, "error", "缺少存档 ID")); return;
                }
                String rawId = requestPath.substring("/api/saves/".length());
                if (rawId.isEmpty()) {
                    sendText(ex, 400, "text/plain", "缺少存档 ID");
                    return;
                }
                // 防路径遍历：净化 ID 并验证结果路径在存档目录内
                String id = sanitizeFileStem(rawId, null);
                if (id == null || id.isEmpty() || !id.equals(rawId)) {
                    sendText(ex, 400, "text/plain", "无效的存档 ID");
                    return;
                }
                Path dir = getSaveSlotsDir();
                Path file = dir.resolve(id + ".json").normalize().toAbsolutePath();
                if (!file.startsWith(dir.toAbsolutePath())) {
                    sendText(ex, 403, "text/plain", "禁止访问");
                    return;
                }
                if (!Files.isRegularFile(file)) {
                    sendText(ex, 404, "text/plain", "存档不存在");
                    return;
                }
                JsonObject slot = readSaveSlot(id);
                String owner = slot != null && slot.has("owner") ? slot.get("owner").getAsString() : "player001";
                String status = slot != null && slot.has("status") ? slot.get("status").getAsString() : "APPROVED";
                if (!user.admin && (!ownsSlot(user, slot, owner) || "APPROVED".equals(status))) {
                    sendJson(ex, 403, Map.of("ok", false, "error", "不能删除其他用户或已审核的存档")); return;
                }
                Files.delete(file);
                WebAuditLog.record(user.username, "删除存档",
                    slot != null && slot.has("name") ? slot.get("name").getAsString() : id);
                RoadDataLoader.refresh();
                JsonObject res = new JsonObject();
                res.addProperty("ok", true);
                sendJson(ex, 200, res);
                return;
            }

            ex.getResponseHeaders().set("Allow", "GET, POST, PUT, DELETE, OPTIONS");
            sendText(ex, 405, "text/plain", "Method Not Allowed");
        } catch (Exception e) {
            sendInternalError(ex, e);
        } finally {
            ex.close();
        }
    }

    private static int countMapSubmissions(String mapId) throws IOException {
        int count = 0;
        try (var stream = Files.list(getSaveSlotsDir())) {
            for (Path file : stream.filter(p -> p.getFileName().toString().endsWith(".json")).collect(Collectors.toList())) {
                try (Reader reader = Files.newBufferedReader(file, StandardCharsets.UTF_8)) {
                    JsonElement element = JsonParser.parseReader(reader);
                    if (!element.isJsonObject()) continue;
                    JsonObject slot = element.getAsJsonObject();
                    String id = slot.has("id") ? slot.get("id").getAsString()
                        : file.getFileName().toString().replaceFirst("\\.json$", "");
                    String slotMapId = slot.has("mapId") ? slot.get("mapId").getAsString() : "MAP_" + id;
                    if (mapId.equals(slotMapId)) count++;
                } catch (Exception ignored) {}
            }
        }
        return count;
    }

    private static boolean ownsSlot(WebUserManager.User user, JsonObject slot, String legacyOwner) {
        if (user == null) return false;
        if (slot != null && slot.has("ownerIdentity")) {
            return user.identityKey().equals(slot.get("ownerIdentity").getAsString());
        }
        return false;
    }

    private static JsonObject readSaveSlot(String id) throws IOException {
        String safe = sanitizeFileStem(id, null);
        if (safe == null || !safe.equals(id)) return null;
        Path dir = getSaveSlotsDir();
        Path file = dir.resolve(safe + ".json").normalize();
        if (!file.startsWith(dir) || !Files.isRegularFile(file)) return null;
        try (Reader reader = Files.newBufferedReader(file, StandardCharsets.UTF_8)) {
            JsonElement element = JsonParser.parseReader(reader);
            return element.isJsonObject() ? element.getAsJsonObject() : null;
        }
    }

    private static void writeSaveSlot(String id, JsonObject slot) throws IOException {
        try (Writer writer = Files.newBufferedWriter(getSaveSlotsDir().resolve(id + ".json"), StandardCharsets.UTF_8)) {
            GSON.toJson(slot, writer);
        }
    }

    private static void supersedeApprovedMap(String mapId) throws IOException {
        try (var stream = Files.list(getSaveSlotsDir())) {
            for (Path file : stream.filter(p -> p.getFileName().toString().endsWith(".json")).collect(Collectors.toList())) {
                String id = file.getFileName().toString().replaceFirst("\\.json$", "");
                JsonObject slot = readSaveSlot(id);
                String slotMapId = slot != null && slot.has("mapId")
                    ? slot.get("mapId").getAsString() : "MAP_" + id;
                String status = slot != null && slot.has("status") ? slot.get("status").getAsString() : "APPROVED";
                if (slot != null && mapId.equals(slotMapId) && "APPROVED".equals(status)) {
                    slot.addProperty("status", "SUPERSEDED");
                    writeSaveSlot(id, slot);
                }
            }
        }
    }

    private static Path resolveStaticFile(String path) {
        if (path == null || path.isEmpty() || "/".equals(path) || "/index.html".equals(path)) {
            path = "/path-editor.html";
        }
        if (path.startsWith("/")) path = path.substring(1);
        for (Path root : STATIC_ROOT_CANDIDATES) {
            if (!Files.isDirectory(root)) continue;
            Path candidate = root.resolve(path).normalize();
            if (!candidate.startsWith(root)) continue;
            if (Files.isRegularFile(candidate)) return candidate;
        }
        return null;
    }

    private static void handleStatic(HttpExchange ex) throws IOException {
        try {
            String method = ex.getRequestMethod();
            if ("OPTIONS".equalsIgnoreCase(method)) {
                applyCors(ex);
                ex.getResponseHeaders().set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
                ex.getResponseHeaders().set("Access-Control-Allow-Headers", "Content-Type");
                ex.sendResponseHeaders(204, -1);
                return;
            }
            if (!"GET".equalsIgnoreCase(method) && !"HEAD".equalsIgnoreCase(method)) {
                sendText(ex, 405, "text/plain", "Method Not Allowed");
                return;
            }
            setSessionCookie(ex);
            String p = ex.getRequestURI().getPath();
            if (p == null || p.isEmpty() || "/".equals(p) || "/index.html".equals(p)) {
                p = "/path-editor.html";
            }
            if (p.startsWith("/")) p = p.substring(1);
            Path normalizedRequest = Paths.get(p).normalize();
            if (normalizedRequest.isAbsolute() || normalizedRequest.startsWith("..")) {
                sendText(ex, 400, "text/plain", "非法静态资源路径");
                return;
            }
            p = normalizedRequest.toString().replace('\\', '/');
            if ("index.html".equalsIgnoreCase(p)) p = "path-editor.html";

            // 1. 优先读取可写运行时数据；这样新保存的清单和道路能立即生效。
            Path file = resolveStaticFile("/" + p);
            if (file != null) {
                String ct = guessMime(file.getFileName().toString());
                long len = Files.size(file);
                ex.getResponseHeaders().set("Content-Type", ct + "; charset=utf-8");
                ex.getResponseHeaders().set("Cache-Control", "no-store, max-age=0");
                applySecurityHeaders(ex);
                applyCors(ex);
                ex.sendResponseHeaders(200, len <= 0 ? 0 : len);
                if (!"HEAD".equalsIgnoreCase(method) && len > 0) {
                    try (OutputStream os = ex.getResponseBody()) { Files.copy(file, os); }
                }
                return;
            }

            // 2. 回退到 JAR 内 classpath（webroot/ 目录）
            String cpPath = CLASSPATH_WEBROOT + "/" + p;
            InputStream cpStream = PathTracingWebServer.class.getResourceAsStream(cpPath);
            if (cpStream != null) {
                try {
                    byte[] bytes = cpStream.readAllBytes();
                    String ct = guessMime(p);
                    ex.getResponseHeaders().set("Content-Type", ct + "; charset=utf-8");
                    ex.getResponseHeaders().set("Cache-Control", "no-store, max-age=0");
                    applySecurityHeaders(ex);
                    applyCors(ex);
                    ex.sendResponseHeaders(200, bytes.length);
                    if (!"HEAD".equalsIgnoreCase(method)) {
                        try (OutputStream os = ex.getResponseBody()) {
                            os.write(bytes);
                        }
                    }
                    return;
                } finally {
                    cpStream.close();
                }
            }

            if (file == null) {
                sendText(ex, 404, "text/html",
                    "<!doctype html><html><head><meta charset='utf-8'><title>404 - PathTracing</title></head>"
                    + "<body style='font-family:Segoe UI,Microsoft YaHei,sans-serif;padding:40px'>"
                    + "<h2>PathTracing Web 服务运行中</h2>"
                    + "<p>找不到该路径: <code>" + escapeHtml(p) + "</code></p>"
                    + "<p><a href='/path-editor.html'>打开路径编辑器</a></p>"
                    + "</body></html>");
                return;
            }
        } catch (Exception e) {
            try { sendInternalError(ex, e); } catch (Exception ignored) {}
        } finally {
            ex.close();
        }
    }

    /** 根据文件名推断 MIME 类型 */
    private static String guessMime(String name) {
        String ct = URLConnection.guessContentTypeFromName(name);
        if (ct != null) return ct;
        String lower = name.toLowerCase();
        if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript";
        if (lower.endsWith(".css")) return "text/css";
        if (lower.endsWith(".json")) return "application/json";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        return "application/octet-stream";
    }
}
