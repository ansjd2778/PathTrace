package path.tracing.client;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import net.fabricmc.api.EnvType;
import net.fabricmc.api.Environment;
import net.fabricmc.fabric.api.event.lifecycle.v1.ServerLifecycleEvents;
import net.fabricmc.loader.api.FabricLoader;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ServerData;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerPlayer;
import path.tracing.PathTracing;

import java.io.IOException;
import java.io.OutputStream;
import java.io.Reader;
import java.io.Writer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 部署形态与身份绑定（REQ-035/036/040/206/208/219/228）。
 *
 * 形态开关落盘 mode.json；桥接固定只绑回环 38472；绑定码 6 位、120 秒过期、用后作废；
 * 编辑锁按世界加，租约 30 秒，识别键为会话 cookie。
 */
@Environment(EnvType.CLIENT)
public final class DetachedMode {
    /** 编辑器端口（REQ-045）。 */
    public static final int EDITOR_PORT = 38471;
    /** 客户端桥接端口（REQ-040），只绑回环。 */
    public static final int BRIDGE_PORT = 38472;

    /** 绑定码有效期（REQ-208）。 */
    public static final long BIND_CODE_TTL_MS = 120 * 1000L;
    /** 编辑锁租约（REQ-219）：30 秒无心跳即释放。 */
    public static final long LOCK_LEASE_MS = 30 * 1000L;
    /** 桥接请求超时与重试（REQ-208）。 */
    public static final int BRIDGE_TIMEOUT_MS = 5000;
    public static final int BRIDGE_MAX_RETRY = 1;

    private static final Path MODE_FILE = Paths.get("config", "path-tracing", "mode.json").toAbsolutePath().normalize();
    private static final Gson GSON = new GsonBuilder().setPrettyPrinting().create();
    private static final SecureRandom RANDOM = new SecureRandom();

    private static volatile boolean detachedForm = false;
    private static volatile String bindCode = "";
    private static volatile long bindCodeExpiresAt = 0L;
    private static volatile boolean bindCodeUsed = false;
    private static volatile MinecraftServer dedicatedServer;
    private static volatile HttpServer bridge;
    private static volatile long bridgeIdleSince = 0L;
    private static volatile boolean bound = false;

    /** worldId → 持锁会话；只保留一个有效持有者。 */
    private static final Map<String, LockEntry> editLockMap = new ConcurrentHashMap<>();

    private static final class LockEntry {
        final String sessionKey;
        final String editorName;
        volatile long lastHeartbeat;

        LockEntry(String sessionKey, String editorName) {
            this.sessionKey = sessionKey;
            this.editorName = editorName;
            this.lastHeartbeat = System.currentTimeMillis();
        }
    }

    private DetachedMode() {}

    // ---------------- 形态开关（REQ-035） ----------------

    /** 是否分离式形态；文件缺失或非法一律按集成式。 */
    public static boolean isDetachedForm() {
        return detachedForm;
    }

    /** 手动切换并落盘（mode.json），重启后保持。 */
    public static synchronized void setDetachedForm(boolean detached) {
        detachedForm = detached;
        try {
            Files.createDirectories(MODE_FILE.getParent());
            JsonObject root = new JsonObject();
            root.addProperty("detachedForm", detached);
            try (Writer writer = Files.newBufferedWriter(MODE_FILE, StandardCharsets.UTF_8)) {
                GSON.toJson(root, writer);
            }
        } catch (IOException e) {
            PathTracing.LOGGER.error("[DetachedMode] 写入 mode.json 失败", e);
        }
    }

    public static synchronized void loadMode() {
        try {
            if (!Files.isRegularFile(MODE_FILE)) {
                detachedForm = false;
                return;
            }
            try (Reader reader = Files.newBufferedReader(MODE_FILE, StandardCharsets.UTF_8)) {
                JsonElement root = JsonParser.parseReader(reader);
                if (root != null && root.isJsonObject() && root.getAsJsonObject().has("detachedForm")) {
                    detachedForm = root.getAsJsonObject().get("detachedForm").getAsBoolean();
                } else {
                    detachedForm = false;
                }
            }
        } catch (Exception e) {
            detachedForm = false;
        }
    }

    // ---------------- 运行时角色与地址（REQ-036 / REQ-215 / REQ-038） ----------------

    /** 当前是否运行在专用服务器进程；双形态据此决定是否提供页面服务。 */
    public static boolean isDedicatedServer() {
        return FabricLoader.getInstance().getEnvironmentType() == EnvType.SERVER;
    }

    /** 是否应提供编辑器页面与地图 API（纯客户端不提供，仅保留只读回环桥接）。 */
    public static boolean shouldServePages() {
        return !isDedicatedServer() && !detachedForm;
    }

    /** 客户端当前连接的服务端地址；未连接返回空串（不引入手动输入）。 */
    public static String currentServerAddress() {
        if (isDedicatedServer()) return "";
        Minecraft client = Minecraft.getInstance();
        ServerData data = client == null ? null : client.getCurrentServer();
        if (data == null || data.ip == null || data.ip.isBlank()) return "";
        return data.ip.trim();
    }

    /** 服务端形态下的在线玩家（REQ-037：/api/player 的数据来源）。 */
    public static List<ServerPlayer> onlinePlayers() {
        MinecraftServer server = dedicatedServer;
        if (server == null) return new ArrayList<>();
        return new ArrayList<>(server.getPlayerList().getPlayers());
    }

    public static MinecraftServer dedicatedServer() {
        return dedicatedServer;
    }

    public static void init() {
        loadMode();
        ServerLifecycleEvents.SERVER_STARTED.register(s -> dedicatedServer = s);
        ServerLifecycleEvents.SERVER_STOPPED.register(s -> dedicatedServer = null);
    }

    // ---------------- 绑定码（REQ-208 / REQ-228） ----------------

    /** 生成 6 位一次性绑定码，120 秒过期。 */
    public static synchronized String issueBindCode() {
        bindCode = String.format("%06d", RANDOM.nextInt(1_000_000));
        bindCodeExpiresAt = System.currentTimeMillis() + BIND_CODE_TTL_MS;
        bindCodeUsed = false;
        return bindCode;
    }

    /** 当前可展示的绑定码；已过期返回空串。 */
    public static synchronized String currentBindCode() {
        if (bindCode.isEmpty()) return "";
        if (bindCodeUsed) return "";
        if (System.currentTimeMillis() > bindCodeExpiresAt) return "";
        return bindCode;
    }

    /** 校验绑定码：一次性、过期即拒、用后作废。 */
    public static synchronized boolean consumeBindCode(String code) {
        if (bindCode.isEmpty() || bindCodeUsed) return false;
        if (System.currentTimeMillis() > bindCodeExpiresAt) return false;
        if (!bindCode.equals(code)) return false;
        bindCodeUsed = true;
        bound = true;
        return true;
    }

    public static boolean isBound() {
        return bound;
    }

    // ---------------- 只读回环桥接（REQ-040） ----------------

    /** 启动只绑回环的桥接服务：/bind 登记绑定码，/bridge/alive 报活，其余一律 404。 */
    public static synchronized void startBridge() {
        if (bridge != null) return;
        if (isDedicatedServer()) return;
        try {
            bridge = HttpServer.create(new InetSocketAddress("127.0.0.1", BRIDGE_PORT), 0);
            bridge.createContext("/bind", DetachedMode::handleBind);
            bridge.createContext("/bridge/alive", ex -> respond(ex, 200, "{\"ok\":true}"));
            bridge.createContext("/", ex -> respond(ex, 404, "{\"ok\":false}"));
            bridge.setExecutor(null);
            bridge.start();
            bridgeIdleSince = System.currentTimeMillis();
            // REQ-040：未绑定空闲 10 分钟自动关闭桥接
            java.util.concurrent.Executors.newSingleThreadScheduledExecutor(r -> {
                Thread t = new Thread(r, "PathTracing-BridgeIdle");
                t.setDaemon(true);
                return t;
            }).scheduleAtFixedRate(DetachedMode::tickBridgeIdle, 60L, 60L, java.util.concurrent.TimeUnit.SECONDS);
            PathTracing.LOGGER.info("[DetachedMode] 桥接已启动: 127.0.0.1:" + BRIDGE_PORT);
        } catch (IOException e) {
            PathTracing.LOGGER.error("[DetachedMode] 桥接启动失败（端口 " + BRIDGE_PORT + "）", e);
        }
    }

    private static void handleBind(HttpExchange ex) throws IOException {
        String query = ex.getRequestURI().getQuery();
        String code = "";
        if (query != null) {
            for (String part : query.split("&")) {
                if (part.startsWith("code=")) code = part.substring(5);
            }
        }
        boolean ok = consumeBindCode(code);
        respond(ex, ok ? 200 : 403, ok ? "{\"ok\":true}" : "{\"ok\":false}");
    }

    private static void respond(HttpExchange ex, int code, String body) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        ex.getResponseHeaders().add("Content-Type", "application/json; charset=utf-8");
        ex.sendResponseHeaders(code, bytes.length);
        try (OutputStream os = ex.getResponseBody()) {
            os.write(bytes);
        }
    }

    /** 未绑定空闲超过 10 分钟则关闭桥接。 */
    public static synchronized void tickBridgeIdle() {
        if (bridge == null || bound) return;
        if (System.currentTimeMillis() - bridgeIdleSince < 10 * 60 * 1000L) return;
        bridge.stop(0);
        bridge = null;
    }

    // ---------------- 编辑锁与旁观（REQ-219 / REQ-206） ----------------

    /** 尝试取锁；同一 cookie 重复获取幂等。 */
    public static synchronized boolean acquireLock(String worldId, String sessionKey, String editorName) {
        pruneExpired(worldId);
        LockEntry entry = editLockMap.get(worldId);
        if (entry == null) {
            editLockMap.put(worldId, new LockEntry(sessionKey, editorName));
            return true;
        }
        return entry.sessionKey.equals(sessionKey);
    }

    /** 心跳续租。 */
    public static synchronized void heartbeat(String worldId, String sessionKey) {
        LockEntry entry = editLockMap.get(worldId);
        if (entry != null && entry.sessionKey.equals(sessionKey)) {
            entry.lastHeartbeat = System.currentTimeMillis();
        }
    }

    /** 释放锁。 */
    public static synchronized void releaseLock(String worldId, String sessionKey) {
        LockEntry entry = editLockMap.get(worldId);
        if (entry != null && entry.sessionKey.equals(sessionKey)) {
            editLockMap.remove(worldId);
        }
    }

    /** 当前世界的编辑者；无人编辑返回空串。 */
    public static synchronized String currentEditor(String worldId) {
        pruneExpired(worldId);
        LockEntry entry = editLockMap.get(worldId);
        return entry == null ? "" : entry.editorName;
    }

    /** 是否只读旁观：锁被他人占用即为只读。 */
    public static synchronized boolean isReadOnlyMode(String worldId, String sessionKey) {
        pruneExpired(worldId);
        LockEntry entry = editLockMap.get(worldId);
        return entry != null && !entry.sessionKey.equals(sessionKey);
    }

    private static void pruneExpired(String worldId) {
        LockEntry entry = editLockMap.get(worldId);
        if (entry == null) return;
        if (System.currentTimeMillis() - entry.lastHeartbeat > LOCK_LEASE_MS) {
            editLockMap.remove(worldId);
        }
    }
}
