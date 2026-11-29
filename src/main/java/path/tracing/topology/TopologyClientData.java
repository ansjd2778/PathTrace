package path.tracing.topology;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import net.fabricmc.loader.api.FabricLoader;
import path.tracing.PathTracing;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

/**
 * 拓扑功能的客户端数据（选区 / 标记点）。
 *
 * <p>之所以放在客户端而不是世界存档：本模组是客户端模组，玩家很可能连的是别人的服务器，
 * 那种情况下客户端拿不到 {@code MinecraftServer}，任何依赖世界存档的读写都会失败。
 * 因此选区与标记点都保存在本机配置文件里，任何服务器环境下都能正常记录与读取。</p>
 */
public final class TopologyClientData {

    /** 标记点（可选功能，与选区一起持久化）。 */
    public static final class Marker {
        public final String id;
        public final int x, y, z;
        public final String label;
        public final String color;

        public Marker(String id, int x, int y, int z, String label, String color) {
            this.id = id;
            this.x = x;
            this.y = y;
            this.z = z;
            this.label = label == null ? "" : label;
            this.color = color == null ? "" : color;
        }
    }

    private static volatile boolean hasSelection = false;
    private static volatile int sx1, sy1, sz1, sx2, sy2, sz2;
    private static volatile boolean loaded = false;
    private static final java.util.List<Marker> markers = new java.util.concurrent.CopyOnWriteArrayList<>();

    private TopologyClientData() {}

    private static Path file() {
        return FabricLoader.getInstance().getConfigDir().resolve("path-tracing").resolve("topology-data.json");
    }

    public static synchronized void setSelection(int x1, int y1, int z1, int x2, int y2, int z2) {
        ensureLoaded();
        sx1 = x1; sy1 = y1; sz1 = z1;
        sx2 = x2; sy2 = y2; sz2 = z2;
        hasSelection = true;
        save();
    }

    public static synchronized boolean hasSelection() {
        ensureLoaded();
        return hasSelection;
    }

    public static synchronized int[] selection() {
        ensureLoaded();
        return hasSelection ? new int[]{sx1, sy1, sz1, sx2, sy2, sz2} : new int[0];
    }

    public static synchronized void clearSelection() {
        hasSelection = false;
        save();
    }

    public static java.util.List<Marker> markers() {
        ensureLoaded();
        return new java.util.ArrayList<>(markers);
    }

    /** 便捷重载：自动生成 id 并返回新标记点。 */
    public static Marker addMarker(int x, int y, int z, String label, String color) {
        Marker m = new Marker(java.util.UUID.randomUUID().toString(), x, y, z, label, color);
        addMarker(m);
        return m;
    }

    public static void addMarker(Marker m) {
        ensureLoaded();
        markers.removeIf(x -> x.id.equals(m.id));
        markers.add(m);
        save();
    }

    public static boolean removeMarker(String id) {
        ensureLoaded();
        boolean ok = markers.removeIf(x -> x.id.equals(id));
        if (ok) save();
        return ok;
    }

    private static synchronized void ensureLoaded() {
        if (loaded) return;
        loaded = true;
        try {
            Path p = file();
            if (!Files.exists(p)) return;
            String text = new String(Files.readAllBytes(p), StandardCharsets.UTF_8);
            JsonObject o = JsonParser.parseString(text).getAsJsonObject();
            if (o.has("selection") && o.get("selection").isJsonArray()) {
                JsonArray a = o.getAsJsonArray("selection");
                if (a.size() == 6) {
                    sx1 = a.get(0).getAsInt(); sy1 = a.get(1).getAsInt(); sz1 = a.get(2).getAsInt();
                    sx2 = a.get(3).getAsInt(); sy2 = a.get(4).getAsInt(); sz2 = a.get(5).getAsInt();
                    hasSelection = true;
                }
            }
            if (o.has("markers") && o.get("markers").isJsonArray()) {
                for (var e : o.getAsJsonArray("markers")) {
                    if (!e.isJsonObject()) continue;
                    JsonObject m = e.getAsJsonObject();
                    markers.add(new Marker(
                        m.has("id") ? m.get("id").getAsString() : java.util.UUID.randomUUID().toString(),
                        m.get("x").getAsInt(), m.get("y").getAsInt(), m.get("z").getAsInt(),
                        m.has("label") ? m.get("label").getAsString() : "",
                        m.has("color") ? m.get("color").getAsString() : ""));
                }
            }
        } catch (Throwable t) {
            PathTracing.LOGGER.warn("[Topology] 读取客户端拓扑数据失败", t);
        }
    }

    private static synchronized void save() {
        try {
            Path p = file();
            Files.createDirectories(p.getParent());
            JsonObject o = new JsonObject();
            if (hasSelection) {
                JsonArray a = new JsonArray();
                a.add(sx1); a.add(sy1); a.add(sz1); a.add(sx2); a.add(sy2); a.add(sz2);
                o.add("selection", a);
            }
            JsonArray arr = new JsonArray();
            for (Marker m : markers) {
                JsonObject c = new JsonObject();
                c.addProperty("id", m.id);
                c.addProperty("x", m.x);
                c.addProperty("y", m.y);
                c.addProperty("z", m.z);
                c.addProperty("label", m.label);
                c.addProperty("color", m.color);
                arr.add(c);
            }
            o.add("markers", arr);
            Files.write(p, o.toString().getBytes(StandardCharsets.UTF_8));
        } catch (Throwable t) {
            PathTracing.LOGGER.warn("[Topology] 写入客户端拓扑数据失败", t);
        }
    }
}