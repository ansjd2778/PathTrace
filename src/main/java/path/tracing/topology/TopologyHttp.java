package path.tracing.topology;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.sun.net.httpserver.HttpExchange;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import path.tracing.PathTracing;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/**
 * 拓扑相关 HTTP 接口。
 *
 * <p>接入方式：由现有 8787 服务（{@code PathTracingWebServer}）在分发前调用
 * {@link #tryHandle(String, HttpExchange, MinecraftServer)}，返回 true 表示已处理。</p>
 *
 * <p>端点（均带 CORS，OPTIONS 预检直接 204）：</p>
 * <ul>
 *   <li>{@code GET  /api/topology?scanId=xxx} —— 拓扑 JSON（vertices + edges + components）</li>
 *   <li>{@code GET  /api/scans} —— 所有扫描任务列表</li>
 *   <li>{@code POST /api/toposcan} —— 提交扫描（body: {"x1":..,"y1":..,"z1":..,"x2":..,"y2":..,"z2":..,"blockId":".."}；不带坐标则用最新选区）</li>
 *   <li>{@code GET  /api/toposelect} —— 最新选区</li>
 *   <li>{@code GET/POST /api/topoblocksetting} —— 读取 / 保存识别方块 id</li>
 *   <li>{@code GET/POST/DELETE /api/markers} —— 标记点增删查</li>
 * </ul>
 *
 * <p>线程安全：Handler 运行在 HTTP 线程，<b>不直接调用任何游戏 API</b>；
 * 需要世界数据的写操作全部通过 {@code server.execute(...)} 回到主线程执行，
 * 并用 CompletableFuture 等待结果（只等待几毫秒，不会阻塞主线程）。</p>
 */
public final class TopologyHttp {

    private TopologyHttp() {
    }

    /** 由 8787 服务调用；返回 true 表示本类已处理该请求。 */
    public static boolean tryHandle(String sub, HttpExchange ex, MinecraftServer server) throws IOException {
        if (sub == null) return false;
        String path = sub;
        int q = path.indexOf('?');
        String query = q >= 0 ? path.substring(q + 1) : "";
        if (q >= 0) path = path.substring(0, q);

        switch (path) {
            case "/topology/chunkgrid": {
                String sid = param(query, "scanId");
                TopologyScanManager.ChunkGrid g = TopologyScanManager.chunkGrid(sid);
                if (g == null) {
                    sendJson(ex, 404, err("no running scan: " + sid));
                } else {
                    JsonObject o = new JsonObject();
                    o.addProperty("ok", true);
                    o.addProperty("cols", g.cols);
                    o.addProperty("rows", g.rows);
                    o.addProperty("green", g.green);
                    o.addProperty("total", g.total);
                    JsonArray st = new JsonArray();
                    for (int s : g.states) st.add(s);
                    o.add("states", st);
                    sendJson(ex, 200, o);
                }
                return true;
            }
            case "/topology/debug": {
                String sid = param(query, "scanId");
                String info = TopologyScanManager.debugInfo(sid);
                JsonObject o = new JsonObject();
                o.addProperty("ok", info != null);
                o.addProperty("info", info == null ? "无该扫描任务" : info);
                sendJsonQuiet(ex, 200, o);
                return true;
            }
            case "/topology": {
                String scanId = param(query, "scanId");
                TopologyResult r = TopologyScanManager.get(scanId);
                if (r == null) {
                    sendJson(ex, 404, err("未找到扫描任务：" + scanId));
                } else {
                    JsonObject payload = toJson(r);
                    TopologyScanManager.ChunkGrid grid = TopologyScanManager.chunkGrid(scanId);
                    if (grid != null) {
                        payload.addProperty("chunkCols", grid.cols);
                        payload.addProperty("chunkRows", grid.rows);
                        payload.addProperty("green", grid.green);
                        payload.addProperty("chunkTotal", grid.total);
                        JsonArray states = new JsonArray();
                        for (int s : grid.states) states.add(s);
                        payload.add("chunks", states);
                    }
                    sendJson(ex, 200, payload);
                }
                return true;
            }
            case "/scans": {
                JsonArray arr = new JsonArray();
                for (TopologyResult r : TopologyScanManager.listResults()) {
                    JsonObject o = new JsonObject();
                    o.addProperty("scanId", r.scanId);
                    o.addProperty("id", r.scanId);            // 与需求原文的 id 字段保持兼容
                    o.addProperty("dimension", r.dimension);
                    o.addProperty("blockId", r.blockId);
                    o.addProperty("status", r.status);
                    o.addProperty("message", r.message);
                    JsonObject area = new JsonObject();
                    area.addProperty("x1", r.minX); area.addProperty("y1", r.minY); area.addProperty("z1", r.minZ);
                    area.addProperty("x2", r.maxX); area.addProperty("y2", r.maxY); area.addProperty("z2", r.maxZ);
                    o.add("area", area);
                    o.addProperty("vertexCount", r.vertexCount());
                    o.addProperty("edgeCount", r.edgeCount());
                    o.addProperty("componentCount", r.componentCount);
                    o.addProperty("startedAt", r.startedAt);
                    o.addProperty("finishedAt", r.finishedAt);
                    arr.add(o);
                }
                JsonObject out = new JsonObject();
                out.add("scans", arr);
                sendJson(ex, 200, out);
                return true;
            }
            case "/toposcan": {
                JsonObject body = readJsonBody(ex);
                if (body == null) {
                    sendJson(ex, 400, err("请求体不是合法 JSON"));
                    return true;
                }
                // 回到主线程提交扫描（需要 ServerLevel / 世界访问）
                withAnyLevel(server, level -> {
                    int[] sel = TopologyClientData.selection();
                    int x1 = optInt(body, "x1", sel.length == 6 ? sel[0] : Integer.MIN_VALUE);
                    int y1 = optInt(body, "y1", sel.length == 6 ? sel[1] : Integer.MIN_VALUE);
                    int z1 = optInt(body, "z1", sel.length == 6 ? sel[2] : Integer.MIN_VALUE);
                    int x2 = optInt(body, "x2", sel.length == 6 ? sel[3] : Integer.MIN_VALUE);
                    int y2 = optInt(body, "y2", sel.length == 6 ? sel[4] : Integer.MIN_VALUE);
                    int z2 = optInt(body, "z2", sel.length == 6 ? sel[5] : Integer.MIN_VALUE);
                    if (x1 == Integer.MIN_VALUE || x2 == Integer.MIN_VALUE) {
                        return "没有可用选区：请先在游戏内用 /toposelect 选两个角，或在请求体里给出坐标";
                    }
                    String blockId = body.has("blockId") && !body.get("blockId").isJsonNull()
                        ? body.get("blockId").getAsString() : null;
                    String id = TopologyScanManager.submit(level, x1, y1, z1, x2, y2, z2, blockId);
                    return id;
                }, result -> {
                    try {
                        if (result == null) {
                            sendJson(ex, 500, err("提交失败"));
                            return;
                        }
                        // submit 返回的是 scanId；若该任务已处于 failed（体积超限/方块不存在），
                        // 直接以 400 + 原因返回，网页无需再轮询就能显示错误。
                        TopologyResult submitted = TopologyScanManager.get(result);
                        if (submitted != null && "failed".equals(submitted.status)) {
                            sendJson(ex, 400, err(submitted.message));
                        } else {
                            JsonObject o = new JsonObject();
                            o.addProperty("scanId", result);
                            sendJson(ex, 200, o);
                        }
                    } catch (IOException e) {
                        PathTracing.LOGGER.warn("[Topology] 返回扫描结果失败", e);
                    }
                });
                return true;
            }
            case "/toposelect": {
                withAnyLevel(server, level -> {
                    int[] sel = TopologyClientData.selection();
                    JsonObject o = new JsonObject();
                    if (sel.length != 6) {
                        o.addProperty("hasSelection", false);
                    } else {
                        o.addProperty("hasSelection", true);
                        o.addProperty("x1", sel[0]); o.addProperty("y1", sel[1]); o.addProperty("z1", sel[2]);
                        o.addProperty("x2", sel[3]); o.addProperty("y2", sel[4]); o.addProperty("z2", sel[5]);
                        o.addProperty("minX", Math.min(sel[0], sel[3]));
                        o.addProperty("minY", Math.min(sel[1], sel[4]));
                        o.addProperty("minZ", Math.min(sel[2], sel[5]));
                        o.addProperty("maxX", Math.max(sel[0], sel[3]));
                        o.addProperty("maxY", Math.max(sel[1], sel[4]));
                        o.addProperty("maxZ", Math.max(sel[2], sel[5]));
                        o.addProperty("volume", TopologyResult.volume(sel[0], sel[1], sel[2], sel[3], sel[4], sel[5]));
                    }
                    return o;
                }, o -> sendJsonQuiet(ex, 200, o));
                return true;
            }
                        case "/topoblocksetting/candidates": {
                String cq = ex.getRequestURI().getQuery();
                String cf = "";
                if (cq != null) {
                    for (String part : cq.split("&")) {
                        if (part.startsWith("q=")) {
                            cf = java.net.URLDecoder.decode(part.substring(2), java.nio.charset.StandardCharsets.UTF_8);
                        }
                    }
                }
                String needle = cf.toLowerCase(java.util.Locale.ROOT);
                JsonObject o = new JsonObject();
                JsonArray arr = new JsonArray();
                for (net.minecraft.resources.ResourceLocation key : net.minecraft.core.Registry.BLOCK.keySet()) {
                    String id = key.toString();
                    if (!needle.isEmpty() && !id.toLowerCase(java.util.Locale.ROOT).contains(needle)) continue;
                    arr.add(id);
                    if (arr.size() >= 40) break;
                }
                o.add("candidates", arr);
                sendJsonQuiet(ex, 200, o);
                return true;
            }
            case "/topoblocksetting": {
                if ("POST".equalsIgnoreCase(ex.getRequestMethod())) {
                    JsonObject body = readJsonBody(ex);
                    if (body == null || !body.has("blockId")) {
                        sendJson(ex, 400, err("请求体需要 blockId 字段"));
                        return true;
                    }
                    String value = body.get("blockId").getAsString();
                    if (TopologyScanManager.expandTargets(value).isEmpty()) {
                        sendJson(ex, 400, err("没有匹配的方块：" + value + "（支持 * 通配，如 mishanguc:road*）"));
                        return true;
                    }
                    // 纯配置：不依赖服务端实例，直接写配置文件
                    TopologySettings.setBlockId(value);
                    String storedId = TopologySettings.blockId();
                    JsonObject saved = new JsonObject();
                    saved.addProperty("ok", true);
                    saved.addProperty("blockId", storedId);
                    saved.addProperty("stale", false);
                    sendJsonQuiet(ex, 200, saved);
                } else {
                    // 纯配置：不依赖服务端实例
                    String storedId = TopologySettings.blockId();
                    boolean usable = !TopologyScanManager.expandTargets(storedId).isEmpty();
                    JsonObject cur = new JsonObject();
                    cur.addProperty("ok", true);
                    cur.addProperty("blockId", usable ? storedId : TopologySettings.DEFAULT_BLOCK_ID);
                    cur.addProperty("stale", !usable);
                    sendJsonQuiet(ex, 200, cur);
                }
                return true;
            }
            case "/markers": {
                String method = ex.getRequestMethod().toUpperCase(java.util.Locale.ROOT);
                if ("GET".equals(method)) {
                    withAnyLevel(server, level -> {
                        JsonArray arr = new JsonArray();
                        for (TopologyClientData.Marker m : TopologyClientData.markers()) {
                            JsonObject o = new JsonObject();
                            o.addProperty("id", m.id);
                            o.addProperty("x", m.x);
                            o.addProperty("y", m.y);
                            o.addProperty("z", m.z);
                            o.addProperty("label", m.label);
                            o.addProperty("color", m.color);
                            arr.add(o);
                        }
                        JsonObject out = new JsonObject();
                        out.add("markers", arr);
                        return out;
                    }, out -> sendJsonQuiet(ex, 200, out));
                } else if ("POST".equals(method)) {
                    JsonObject body = readJsonBody(ex);
                    if (body == null) {
                        sendJson(ex, 400, err("请求体不是合法 JSON"));
                        return true;
                    }
                    withAnyLevel(server, level -> {
                        TopologyClientData.Marker m = TopologyClientData.addMarker(
                            optInt(body, "x", 0), optInt(body, "y", 0), optInt(body, "z", 0),
                            body.has("label") ? body.get("label").getAsString() : "",
                            body.has("color") ? body.get("color").getAsString() : "");
                        JsonObject o = new JsonObject();
                        o.addProperty("ok", true);
                        o.addProperty("id", m.id);
                        return o;
                    }, o -> sendJsonQuiet(ex, 200, o));
                } else if ("DELETE".equals(method)) {
                    String id = param(query, "id");
                    withAnyLevel(server, level -> {
                        boolean ok = TopologyClientData.removeMarker(id);
                        JsonObject o = new JsonObject();
                        o.addProperty("ok", ok);
                        return o;
                    }, o -> sendJsonQuiet(ex, 200, o));
                } else {
                    sendJson(ex, 405, err("不支持的方法：" + method));
                }
                return true;
            }
            default:
                return false;
        }
    }

    // ---------------- 结果 JSON ----------------

    /** 把结果转成 {"vertices":[{x,y,z,component}],"edges":[[i,j]],...}。 */
    private static JsonObject toJson(TopologyResult r) {
        JsonObject out = new JsonObject();
        out.addProperty("scanId", r.scanId);
        out.addProperty("dimension", r.dimension);
        out.addProperty("blockId", r.blockId);
        out.addProperty("status", r.status);
        out.addProperty("message", r.message);
        JsonObject area = new JsonObject();
        area.addProperty("x1", r.minX); area.addProperty("y1", r.minY); area.addProperty("z1", r.minZ);
        area.addProperty("x2", r.maxX); area.addProperty("y2", r.maxY); area.addProperty("z2", r.maxZ);
        out.add("area", area);
        out.addProperty("componentCount", r.componentCount);
        out.addProperty("vertexCount", r.vertexCount());
        out.addProperty("edgeCount", r.edgeCount());

        JsonArray vertices = new JsonArray();
        for (int i = 0; i < r.vx.length; i++) {
            JsonObject v = new JsonObject();
            v.addProperty("x", r.vx[i]);
            v.addProperty("y", r.vy[i]);
            v.addProperty("z", r.vz[i]);
            v.addProperty("component", r.vComponent[i]);
            vertices.add(v);
        }
        out.add("vertices", vertices);

        JsonArray edges = new JsonArray();
        for (int i = 0; i < r.edgeA.length; i++) {
            JsonArray e = new JsonArray();
            e.add(r.edgeA[i]);
            e.add(r.edgeB[i]);
            edges.add(e);
        }
        out.add("edges", edges);
        return out;
    }

    // ---------------- 主线程调度 ----------------

    private interface MainThreadWork<T> {
        T run(net.minecraft.world.level.Level level);
    }

    private interface JsonSink<T> {
        void accept(T value);
    }

    /** 把工作提交到服务端主线程，并在完成回调里写响应（回调仍在 HTTP 调用栈上执行，避免线程切换丢失 exchange）。 */
    /** 有服务端就在服务端主线程执行；没有（连远程服务器）就退回客户端线程执行。 */
    private static <T> void withAnyLevel(MinecraftServer server, MainThreadWork<T> work, JsonSink<T> sink) {
        if (server != null) {
            withAnyLevel(server, work, sink);
            return;
        }
        net.minecraft.client.Minecraft mc = net.minecraft.client.Minecraft.getInstance();
        java.util.concurrent.CompletableFuture<T> future = new java.util.concurrent.CompletableFuture<>();
        mc.execute(() -> {
            try {
                if (mc.level == null) {
                    PathTracing.LOGGER.warn("[Topology] 客户端世界为空，无法执行");
                    future.complete(null);
                    return;
                }
                future.complete(work.run(mc.level));
            } catch (Throwable t) {
                PathTracing.LOGGER.warn("[Topology] 客户端任务失败", t);
                future.complete(null);
            }
        });
        try {
            sink.accept(future.get(8L, java.util.concurrent.TimeUnit.SECONDS));
        } catch (Exception e) {
            PathTracing.LOGGER.warn("[Topology] 等待客户端结果超时", e);
            sink.accept(null);
        }
    }

    private static <T> void withMainThread(MinecraftServer server, MainThreadWork<T> work, JsonSink<T> sink) {
        if (server == null) {
            PathTracing.LOGGER.warn("[Topology] 服务端实例为空，无法在主线程执行");
            sink.accept(null);
            return;
        }
        // 主线程只负责计算，绝不写 socket；HTTP 线程用 Future 等结果后自己写响应。
        java.util.concurrent.CompletableFuture<T> future = new java.util.concurrent.CompletableFuture<>();
        server.execute(() -> {
            try {
                future.complete(work.run(server.overworld()));
            } catch (Throwable t) {
                PathTracing.LOGGER.warn("[Topology] 主线程任务失败", t);
                future.complete(null);
            }
        });
        try {
            sink.accept(future.get(8L, java.util.concurrent.TimeUnit.SECONDS));
        } catch (Exception e) {
            PathTracing.LOGGER.warn("[Topology] 等待主线程结果超时或中断", e);
            sink.accept(null);
        }
    }

    private static void sendJsonQuiet(HttpExchange ex, int code, Object obj) {
        try {
            sendJson(ex, code, obj);
        } catch (IOException e) {
            PathTracing.LOGGER.warn("[Topology] 写响应失败", e);
        }
    }

    // ---------------- 基础工具 ----------------

    private static JsonObject err(String message) {
        JsonObject o = new JsonObject();
        o.addProperty("ok", false);
        o.addProperty("error", message == null ? "" : message);
        return o;
    }

    private static void sendJson(HttpExchange ex, int code, Object obj) throws IOException {
        byte[] body = (obj instanceof JsonElement
            ? ((JsonElement) obj).toString()
            : String.valueOf(obj)).getBytes(StandardCharsets.UTF_8);
        ex.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
        ex.getResponseHeaders().set("Access-Control-Allow-Origin", "*");
        ex.getResponseHeaders().set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
        ex.getResponseHeaders().set("Access-Control-Allow-Headers", "Content-Type");
        ex.getResponseHeaders().set("Cache-Control", "no-store");
        ex.sendResponseHeaders(code, body.length);
        try (OutputStream os = ex.getResponseBody()) {
            os.write(body);
        }
    }

    /** 只对拓扑自己的端点做 OPTIONS 204，避免影响 8787 服务其它端点的预检语义。 */
    public static boolean handlePreflight(HttpExchange ex) throws IOException {
        String p = ex.getRequestURI().getPath();
        boolean ours = p.startsWith("/api/topology") || p.startsWith("/api/scans")
            || p.startsWith("/api/toposcan") || p.startsWith("/api/toposelect")
            || p.startsWith("/api/topoblocksetting") || p.startsWith("/api/markers");
        if (!ours || !"OPTIONS".equalsIgnoreCase(ex.getRequestMethod())) return false;
        ex.getResponseHeaders().set("Access-Control-Allow-Origin", "*");
        ex.getResponseHeaders().set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
        ex.getResponseHeaders().set("Access-Control-Allow-Headers", "Content-Type");
        ex.sendResponseHeaders(204, -1);
        ex.close();
        return true;
    }

    private static JsonObject readJsonBody(HttpExchange ex) {
        try (InputStream in = ex.getRequestBody()) {
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
            String text = new String(bos.toByteArray(), StandardCharsets.UTF_8).trim();
            if (text.isEmpty()) return new JsonObject();
            JsonElement el = JsonParser.parseString(text);
            return el.isJsonObject() ? el.getAsJsonObject() : null;
        } catch (Exception e) {
            return null;
        }
    }

    private static String param(String query, String key) {
        if (query == null || query.isEmpty()) return "";
        for (String part : query.split("&")) {
            int eq = part.indexOf('=');
            if (eq <= 0) continue;
            if (key.equals(part.substring(0, eq))) {
                try {
                    return java.net.URLDecoder.decode(part.substring(eq + 1), "UTF-8");
                } catch (Exception e) {
                    return part.substring(eq + 1);
                }
            }
        }
        return "";
    }

    private static int optInt(JsonObject body, String key, int def) {
        try {
            if (body != null && body.has(key) && !body.get(key).isJsonNull()) {
                return body.get(key).getAsInt();
            }
        } catch (Exception ignored) {
        }
        return def;
    }
}
