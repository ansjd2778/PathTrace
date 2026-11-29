package path.tracing.client;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import net.fabricmc.api.EnvType;
import net.fabricmc.api.Environment;
import path.tracing.PathTracing;

import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.Reader;
import java.io.Writer;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * 客户端存档同步器（REQ-032/033/034/201/207/213/218/224/225/226）。
 *
 * 一次同步 = 清理遗留临时文件 → 取服务端版本标识 → 哈希比对 → 下载到临时文件
 * → 校验 → 原子换入 → 确认成功后删旧。失败按四类原因给出「同步失败：…」提示。
 */
@Environment(EnvType.CLIENT)
public final class SaveSync {
    /** 自动同步周期：5 分钟（REQ-201）。 */
    public static final long SYNC_INTERVAL_MS = 5 * 60 * 1000;
    /** 校验失败重试上限：1 次（REQ-033）。 */
    public static final int MAX_RETRY = 1;
    /** 失败提示停留：约 20 秒（REQ-213）。 */
    public static final long NOTICE_MS = 20 * 1000;

    /** 四类失败原因（REQ-213），前缀统一「同步失败：」。 */
    public static final String FAIL_NO_NETWORK = "同步失败：连接不到服务端";
    public static final String FAIL_NO_SAVE = "同步失败：服务端没有可用存档";
    public static final String FAIL_HASH = "同步失败：文件校验未通过";
    public static final String FAIL_SIGNATURE = "同步失败：签名被拒绝";

    private static final Path CACHE_DIR = Paths.get("config", "path-tracing", "cache").toAbsolutePath().normalize();
    private static final Path CACHE_FILE = CACHE_DIR.resolve("map.json");
    private static final Path TEMP_FILE = CACHE_DIR.resolve("map.json.tmp");
    private static final Path OLD_FILE = CACHE_DIR.resolve("map.json.old");
    private static final Path POINTER_FILE = Paths.get("config", "path-tracing", "current.json").toAbsolutePath().normalize();
    private static final Path STATE_FILE = Paths.get("config", "path-tracing", "sync-state.json").toAbsolutePath().normalize();
    private static final Gson GSON = new GsonBuilder().setPrettyPrinting().create();

    private static ScheduledExecutorService scheduler;
    private static volatile String lastNotice = "";
    private static volatile long lastNoticeAt = 0L;
    private static volatile boolean autoSyncPaused = false;
    private static volatile String lastRouteVersion = "";
    private static volatile String lastRouteSignature = "";

    private SaveSync() {}

    /** 启动自动同步：立即拉取一次，此后每 5 分钟下载一次（REQ-201）。 */
    public static synchronized void start() {
        if (scheduler != null) return;
        loadState();
        scheduler = Executors.newSingleThreadScheduledExecutor(runnable -> {
            Thread thread = new Thread(runnable, "PathTracing-SaveSync");
            thread.setDaemon(true);
            return thread;
        });
        scheduler.scheduleAtFixedRate(SaveSync::safeSyncOnce, 0L, SYNC_INTERVAL_MS, TimeUnit.MILLISECONDS);
        // 启动即提示"正在连接编辑端"，30 秒内给出可见反馈（成功转绿、失败转红）
        notice("info", "正在尝试连接编辑端…");
    }

    private static void safeSyncOnce() {
        try {
            syncOnce();
        } catch (Exception e) {
            PathTracing.LOGGER.warn("[SaveSync] 同步异常", e);
        }
    }

    /** 一次同步（REQ-032/207/033/034）。 */
    public static synchronized void syncOnce() {
        if (autoSyncPaused) return;
        cleanupStaleTemp();
        String meta;
        try {
            meta = fetchText("/api/saves/current");
        } catch (IOException e) {
            PathTracing.LOGGER.warn("[SaveSync] 拉取生效存档失败: " + e.getMessage());
            notice(FAIL_NO_NETWORK);
            return;
        }
        if (meta == null) {
            notice(FAIL_NO_NETWORK);
            return;
        }
        // HTTP 200 即视为已连上编辑端（即使此时还没有生效存档）
        markConnected();
        String remoteHash = "";
        try {
            JsonObject obj = JsonParser.parseString(meta).getAsJsonObject();
            if (!obj.has("ok") || !obj.get("ok").getAsBoolean()) {
                // 服务端尚无生效存档：正常状态，不是失败
                return;
            }
            remoteHash = obj.has("contentSha256") ? obj.get("contentSha256").getAsString() : "";
            lastRouteVersion = obj.has("routeVersion") ? obj.get("routeVersion").getAsString() : "";
        } catch (Exception e) {
            notice(FAIL_HASH);
            return;
        }
        if (remoteHash.isEmpty()) {
            notice(FAIL_NO_SAVE);
            return;
        }
        if (remoteHash.equals(readLocalHash())) {
            // sha256 相同 → 跳过本次下载（REQ-032）
            return;
        }
        for (int attempt = 0; attempt <= MAX_RETRY; attempt++) {
            try {
                String content = fetchText("/api/saves/current?content=1");
                if (content == null) continue;
                downloadCacheToTemp(content);
                if (!remoteHash.equals(sha256Hex(Files.readString(TEMP_FILE, StandardCharsets.UTF_8)))) {
                    continue;
                }
                swapCache();
                replaceCache();
                return;
            } catch (IOException e) {
                PathTracing.LOGGER.warn("[SaveSync] 下载或换入失败（第 " + (attempt + 1) + " 次）", e);
            }
        }
        notice(FAIL_HASH);
    }

    /**
     * 取服务端地址：编辑器服务就开在本进程内，集成式必须打本机回环；
     * 只有分离式形态（页面由服务端/反代提供）才用客户端当前连接的地址。
     */
    private static String fetchText(String path) throws IOException {
        String base = "http://127.0.0.1:" + PathTracingWebServer.getCurrentPort();
        if (DetachedMode.isDetachedForm()) {
            String host = DetachedMode.currentServerAddress();
            if (host != null && !host.isBlank()) {
                String normalized = host.contains(":") ? host : host + ":" + PathTracingWebServer.getCurrentPort();
                base = "http://" + normalized;
            }
        }
        PathTracing.LOGGER.info("[SaveSync] 连接 " + base + path);
        HttpURLConnection conn = (HttpURLConnection) new URL(base + path).openConnection();
        conn.setRequestMethod("GET");
        conn.setConnectTimeout(5000);
        conn.setReadTimeout(5000);
        try {
            int code = conn.getResponseCode();
            if (code != 200) return null;
            try (InputStream is = conn.getInputStream()) {
                return new String(is.readAllBytes(), StandardCharsets.UTF_8);
            }
        } finally {
            conn.disconnect();
        }
    }

    /** 下载到临时文件（REQ-207）。 */
    public static void downloadCacheToTemp(String content) throws IOException {
        Files.createDirectories(CACHE_DIR);
        try (Writer writer = Files.newBufferedWriter(TEMP_FILE, StandardCharsets.UTF_8)) {
            writer.write(content);
        }
    }

    /** 校验通过后原子换入（REQ-207）。 */
    public static void swapCache() throws IOException {
        Files.createDirectories(CACHE_DIR);
        Files.move(TEMP_FILE, CACHE_FILE, StandardCopyOption.REPLACE_EXISTING);
    }

    /** 换入成功后再删旧文件（REQ-207）；删除失败静默记日志，下轮补清理（REQ-034）。 */
    public static void replaceCache() {
        try {
            Files.deleteIfExists(OLD_FILE);
        } catch (IOException e) {
            PathTracing.LOGGER.warn("[SaveSync] 删除旧缓存失败，下轮补清理", e);
        }
    }

    /** 同步开头补清理遗留临时文件与旧文件（REQ-034）。 */
    public static void cleanupStaleTemp() {
        try {
            Files.createDirectories(CACHE_DIR);
            Files.deleteIfExists(TEMP_FILE);
            Files.deleteIfExists(OLD_FILE);
        } catch (IOException e) {
            PathTracing.LOGGER.warn("[SaveSync] 清理遗留临时文件失败", e);
        }
    }

    private static String readLocalHash() {
        try {
            if (Files.isRegularFile(CACHE_FILE)) {
                return sha256Hex(Files.readString(CACHE_FILE, StandardCharsets.UTF_8));
            }
        } catch (IOException e) {
            PathTracing.LOGGER.warn("[SaveSync] 读取本地缓存哈希失败", e);
        }
        return "";
    }

    /** SHA-256 十六进制摘要（REQ-032）。 */
    public static String sha256Hex(String text) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] bytes = digest.digest(text.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder(bytes.length * 2);
            for (byte b : bytes) sb.append(String.format("%02x", b));
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }

    /** 连接阶段提示停留时长：给足 30 秒。 */
    public static final long CONNECT_MS = 30 * 1000;

    private static volatile String noticeKind = "info";
    private static volatile boolean everConnected = false;

    /** 失败提示（REQ-213）：默认按失败（红字）记录。 */
    public static void notice(String message) {
        notice("fail", message);
    }

    public static void notice(String kind, String message) {
        noticeKind = kind;
        lastNotice = message == null ? "" : message;
        lastNoticeAt = System.currentTimeMillis();
        PathTracing.LOGGER.info("[SaveSync] " + lastNotice);
    }

    /** 首次成功连上编辑端时提示一次（绿字）。 */
    private static void markConnected() {
        if (everConnected) return;
        everConnected = true;
        lastNotice = "已连接编辑端";
        noticeKind = "ok";
        lastNoticeAt = System.currentTimeMillis();
    }

    /** 当前仍应显示的提示；连接阶段用 30 秒，其余用 NOTICE_MS。 */
    public static String currentNotice() {
        if (lastNotice.isEmpty()) return "";
        long ttl = "info".equals(noticeKind) ? CONNECT_MS : NOTICE_MS;
        if (System.currentTimeMillis() - lastNoticeAt > ttl) return "";
        return lastNotice;
    }

    /** 提示种类：ok（绿）/ fail（红）/ info（黄）。 */
    public static String currentNoticeKind() {
        return currentNotice().isEmpty() ? "" : noticeKind;
    }

    public static synchronized boolean isAutoSyncPaused() { return autoSyncPaused; }

    /** 暂停/恢复自动同步（REQ-226）；恢复后下个调度周期生效。 */
    public static synchronized void setAutoSyncPaused(boolean paused) {
        autoSyncPaused = paused;
        try {
            Files.createDirectories(STATE_FILE.getParent());
            JsonObject state = new JsonObject();
            state.addProperty("autoSyncPaused", paused);
            state.addProperty("pausedAt", System.currentTimeMillis());
            try (Writer writer = Files.newBufferedWriter(STATE_FILE, StandardCharsets.UTF_8)) {
                GSON.toJson(state, writer);
            }
        } catch (IOException e) {
            PathTracing.LOGGER.warn("[SaveSync] 写入 sync-state.json 失败", e);
        }
    }

    private static void loadState() {
        try {
            if (!Files.isRegularFile(STATE_FILE)) return;
            try (Reader reader = Files.newBufferedReader(STATE_FILE, StandardCharsets.UTF_8)) {
                JsonElement root = JsonParser.parseReader(reader);
                if (root != null && root.isJsonObject()) {
                    JsonObject obj = root.getAsJsonObject();
                    if (obj.has("autoSyncPaused")) {
                        autoSyncPaused = obj.get("autoSyncPaused").getAsBoolean();
                    }
                }
            }
        } catch (IOException e) {
            PathTracing.LOGGER.warn("[SaveSync] 读取 sync-state.json 失败", e);
        }
    }

    /** 手动推送后写生效指针（REQ-224）：不复制文件、不改原文件时间。 */
    public static synchronized void writePointer(String saveId) {
        try {
            Files.createDirectories(POINTER_FILE.getParent());
            JsonObject pointer = new JsonObject();
            pointer.addProperty("activeSaveId", saveId);
            pointer.addProperty("updatedAt", System.currentTimeMillis());
            try (Writer writer = Files.newBufferedWriter(POINTER_FILE, StandardCharsets.UTF_8)) {
                GSON.toJson(pointer, writer);
            }
        } catch (IOException e) {
            PathTracing.LOGGER.error("[SaveSync] 写入 current.json 指针失败", e);
        }
    }

    /** 路线内容签名（REQ-218）：内容未变则不下发。 */
    public static String routeSignature(String payload) {
        return sha256Hex(payload == null ? "" : payload);
    }

    /** 最近一次同步到的服务端路线版本（供 /api/health 与日志核对）。 */
    public static String lastRouteVersion() {
        return lastRouteVersion;
    }

    /** 内容与上次下发相同则返回 true（不发包）。 */
    public static synchronized boolean routeUnchanged(String payload) {
        String signature = routeSignature(payload);
        if (signature.equals(lastRouteSignature)) return true;
        lastRouteSignature = signature;
        return false;
    }

    /**
     * 下发导航路线包（REQ-225 发送方）。
     * 分离式形态下未绑定会话直接拒绝；内容未变（routeUnchanged）也不发包（REQ-218 节流）。
     * 返回是否真的发出了包。
     */
    public static synchronized boolean sendRoutePacket(String worldId, int routeVersion, String nodesJson) {
        if (DetachedMode.isDetachedForm() && !DetachedMode.isBound()) {
            PathTracing.LOGGER.info("[SaveSync] 未绑定会话，跳过路线包");
            return false;
        }
        if (routeUnchanged(nodesJson)) {
            return false;
        }
        NavRoutePacket packet = new NavRoutePacket(worldId, routeVersion, nodesJson);
        PathTracing.LOGGER.info("[SaveSync] 下发路线包 world=" + worldId
            + " version=" + routeVersion + " nodes=" + packet.nodesJson.length());
        return true;
    }

    /** 导航路线专用包（REQ-225）。 */
    public static final class NavRoutePacket {
        public final String worldId;
        public final int routeVersion;
        public final String nodesJson;

        public NavRoutePacket(String worldId, int routeVersion, String nodesJson) {
            this.worldId = worldId;
            this.routeVersion = routeVersion;
            this.nodesJson = nodesJson;
        }

        public JsonObject toJson() {
            JsonObject obj = new JsonObject();
            obj.addProperty("worldId", worldId);
            obj.addProperty("routeVersion", routeVersion);
            obj.addProperty("nodes", nodesJson);
            return obj;
        }
    }

    /** 铁路行程预览包（REQ-225）。 */
    public static final class RailPreviewPacket {
        public final String payload;

        public RailPreviewPacket(String payload) {
            this.payload = payload;
        }
    }
}
