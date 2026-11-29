package path.tracing.topology;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import net.fabricmc.loader.api.FabricLoader;
import path.tracing.PathTracing;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

/**
 * 拓扑功能的纯配置项（不依赖世界/服务端）。
 *
 * <p>识别方块 id 之所以放在这里而不是世界存档里：HTTP 端点可能在拿不到
 * {@code MinecraftServer} 时被调用（例如单人还未进入世界、或连接到远程服务器），
 * 若把配置绑定到服务端主线程，就会得到 null 响应。配置文件与游戏内世界无关，
 * 因此任何情况下都能读写。</p>
 */
public final class TopologySettings {

    /** 默认识别方块：带通配，覆盖 road_block / road_slab / road_filled_* 等全部路面方块。 */
    public static final String DEFAULT_BLOCK_ID = "mishanguc:road*";

    private static volatile String blockId = DEFAULT_BLOCK_ID;
    private static volatile boolean loaded = false;
    /** 每 tick 基础预算（毫秒）；区块很密时会自动用慢态预算。 */
    private static volatile int budgetMs = 12;
    private static volatile int slowBudgetMs = 30;

    private TopologySettings() {}

    private static Path file() {
        return FabricLoader.getInstance().getConfigDir().resolve("path-tracing").resolve("topology.json");
    }

    public static synchronized String blockId() {
        ensureLoaded();
        return blockId;
    }

    public static synchronized void setBlockId(String value) {
        if (value == null || value.trim().isEmpty()) return;
        ensureLoaded();
        blockId = value.trim();
        save();
    }

    public static int budgetMs() { ensureLoaded(); return Math.max(4, Math.min(50, budgetMs)); }

    public static int slowBudgetMs() { ensureLoaded(); return Math.max(budgetMs(), Math.min(80, slowBudgetMs)); }

    private static void ensureLoaded() {
        if (loaded) return;
        loaded = true;
        try {
            Path p = file();
            if (!Files.exists(p)) return;
            String text = new String(Files.readAllBytes(p), StandardCharsets.UTF_8);
            JsonObject o = JsonParser.parseString(text).getAsJsonObject();
            if (o.has("blockId") && !o.get("blockId").isJsonNull()) {
                String v = o.get("blockId").getAsString().trim();
                if (!v.isEmpty()) blockId = v;
            }
            if (o.has("budgetMs")) budgetMs = o.get("budgetMs").getAsInt();
            if (o.has("slowBudgetMs")) slowBudgetMs = o.get("slowBudgetMs").getAsInt();
        } catch (Throwable t) {
            PathTracing.LOGGER.warn("[Topology] 读取配置失败，使用默认值", t);
        }
    }

    private static void save() {
        try {
            Path p = file();
            Files.createDirectories(p.getParent());
            JsonObject o = new JsonObject();
            o.addProperty("blockId", blockId);
            o.addProperty("budgetMs", budgetMs);
            o.addProperty("slowBudgetMs", slowBudgetMs);
            Files.write(p, o.toString().getBytes(StandardCharsets.UTF_8));
        } catch (Throwable t) {
            PathTracing.LOGGER.warn("[Topology] 写入配置失败", t);
        }
    }
}