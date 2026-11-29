package path.tracing.client;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import net.fabricmc.api.EnvType;
import net.fabricmc.api.Environment;
import net.minecraft.core.BlockPos;

import java.io.IOException;
import java.io.Reader;
import java.io.Writer;
import java.nio.charset.StandardCharsets;
import path.tracing.PathTracing;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

@Environment(EnvType.CLIENT)
public class ClientPathPointsManager {

    private static final CopyOnWriteArrayList<BlockPos> pathPoints = new CopyOnWriteArrayList<>();
    private static volatile String lastStatusMessage = "";
    private static volatile long lastStatusTime = 0;
    private static volatile String currentRoadName = "";
    private static volatile String currentRoadSourcePath = "";
    private static volatile double currentRoadLabelX = Double.NaN;
    private static volatile double currentRoadLabelZ = Double.NaN;
    private static final Gson GSON = new GsonBuilder().setPrettyPrinting().create();

    private static Path getBaseDir() {
        Path dir = Paths.get("config", "path-tracing", "paths");
        try {
            Files.createDirectories(dir);
        } catch (IOException ignored) {
        }
        return dir;
    }

    private static Path getRoadMetaFile() {
        return Paths.get("config", "path-tracing", "road_meta.json");
    }

    static {
        Path roadMetaFile = getRoadMetaFile();
        try (Reader r = Files.isRegularFile(roadMetaFile)
                ? Files.newBufferedReader(roadMetaFile, StandardCharsets.UTF_8)
                : new java.io.StringReader("{}")) {
            JsonObject obj = JsonParser.parseReader(r).getAsJsonObject();
            if (obj.has("roadName")) {
                currentRoadName = obj.get("roadName").getAsString();
            }
            if (obj.has("labelX")) {
                currentRoadLabelX = obj.get("labelX").getAsDouble();
            }
            if (obj.has("labelZ")) {
                currentRoadLabelZ = obj.get("labelZ").getAsDouble();
            }
            if (obj.has("sourcePath")) {
                currentRoadSourcePath = obj.get("sourcePath").getAsString();
            }
        } catch (Exception e) {
            PathTracing.LOGGER.warn("[PathTracing] 读取道路元信息失败", e);
        }
    }

    public static class ExportResult {
        public final boolean success;
        public final String message;
        public final Path file;
        public ExportResult(boolean success, String message, Path file) {
            this.success = success; this.message = message; this.file = file;
        }
    }

    public static ExportResult exportToJson(String name) {
        try {
            String ts = new SimpleDateFormat("yyyyMMdd_HHmmss").format(new Date());
            String safeName = (name == null || name.isBlank()) ? ts
                : name.replaceAll("[^A-Za-z0-9_\\-]", "_") + "_" + ts;
            Path out = getBaseDir().resolve(safeName + ".json");
            JsonArray pts = new JsonArray();
            for (BlockPos p : pathPoints) {
                JsonArray arr = new JsonArray();
                arr.add(p.getX()); arr.add(p.getY()); arr.add(p.getZ());
                pts.add(arr);
            }
            try (Writer w = Files.newBufferedWriter(out, StandardCharsets.UTF_8)) {
                GSON.toJson(pts, w);
            }
            String msg = String.format("已导出 %d 个点 → %s", pathPoints.size(), out.toAbsolutePath());
            setStatus("已导出 " + pathPoints.size() + " 个点");
            return new ExportResult(true, msg, out);
        } catch (Exception e) {
            String msg = "导出失败: " + e.getMessage();
            setStatus("导出失败");
            return new ExportResult(false, msg, null);
        }
    }

    public static ExportResult importFromJson(String filename) {
        Path candidate = null;
        if (filename == null || filename.isBlank()) {
            try {
                candidate = Files.list(getBaseDir())
                    .filter(p -> p.toString().endsWith(".json"))
                    .sorted((a, b) -> {
                        try { return Files.getLastModifiedTime(b).compareTo(Files.getLastModifiedTime(a)); }
                        catch (IOException ignored) { return 0; }
                    })
                    .findFirst().orElse(null);
            } catch (IOException ignored) { }
            if (candidate == null) return new ExportResult(false, "没有可导入的 JSON 文件", null);
        } else {
            String fn = filename.endsWith(".json") ? filename : filename + ".json";
            candidate = getBaseDir().resolve(fn);
            if (!Files.isRegularFile(candidate)) candidate = Paths.get(fn);
            if (!Files.isRegularFile(candidate)) candidate = Paths.get(filename);
            if (!Files.isRegularFile(candidate)) return new ExportResult(false, "找不到文件: " + filename, null);
        }
        try (Reader r = Files.newBufferedReader(candidate, StandardCharsets.UTF_8)) {
            JsonArray arr = JsonParser.parseReader(r).getAsJsonArray();
            CopyOnWriteArrayList<BlockPos> next = new CopyOnWriteArrayList<>();
            for (int i = 0; i < arr.size(); i++) {
                JsonArray c = arr.get(i).getAsJsonArray();
                if (c.size() < 2) continue;
                int x = c.get(0).getAsInt();
                if (c.size() < 3) {
                    PathTracing.LOGGER.warn("[PathPoints] 跳过缺少 Y 坐标的点: " + c);
                    continue;
                }
                int y = c.get(1).getAsInt();
                int z = c.get(2).getAsInt();
                next.add(new BlockPos(x, y, z).immutable());
            }
            pathPoints.clear();
            pathPoints.addAll(next);
            resetRoadMeta();
            String msg = String.format("已导入 %d 个点 ← %s", next.size(), candidate.toAbsolutePath());
            setStatus("已导入 " + next.size() + " 个点");
            return new ExportResult(true, msg, candidate);
        } catch (Exception e) {
            String msg = "导入失败: " + e.getMessage();
            setStatus("导入失败");
            return new ExportResult(false, msg, null);
        }
    }

    public static List<BlockPos> getAllPoints() {
        return new ArrayList<>(pathPoints);
    }

    public static int size() {
        return pathPoints.size();
    }

    public static BlockPos getLastPoint() {
        if (pathPoints.isEmpty()) return null;
        return pathPoints.get(pathPoints.size() - 1);
    }

    public static BlockPos getPoint(int index) {
        if (index < 0 || index >= pathPoints.size()) return null;
        return pathPoints.get(index);
    }

    public static boolean addPoint(BlockPos pos) {
        if (pos == null) return false;
        if (!pathPoints.isEmpty() && pathPoints.get(pathPoints.size() - 1).equals(pos)) {
            setStatus("位置相同，跳过重复点");
            return false;
        }
        pathPoints.add(pos.immutable());
        setStatus(String.format("已添加第%d个点 (%d, %d, %d)",
            pathPoints.size(), pos.getX(), pos.getY(), pos.getZ()));
        return true;
    }

    public static boolean undoLast() {
        if (pathPoints.isEmpty()) {
            setStatus("没有可撤销的点");
            return false;
        }
        BlockPos removed = pathPoints.remove(pathPoints.size() - 1);
        setStatus(String.format("已撤销点 (%d, %d, %d)，剩余%d个",
            removed.getX(), removed.getY(), removed.getZ(), pathPoints.size()));
        return true;
    }

    public static void clearAll() {
        int count = pathPoints.size();
        pathPoints.clear();
        resetRoadMeta();
        setStatus(count == 0 ? "列表为空" : ("已清空所有 " + count + " 个点"));
    }

    /** 仅清除点列表，保留道路元信息（供 Web 端推送同步使用） */
    public static void clearPointsOnly() {
        int count = pathPoints.size();
        pathPoints.clear();
        setStatus(count == 0 ? "列表为空" : ("已清空 " + count + " 个点（保留道路元信息）"));
    }

    public static String getCurrentRoadName() {
        return currentRoadName == null ? "" : currentRoadName;
    }

    public static double getCurrentRoadLabelX() { return currentRoadLabelX; }
    public static double getCurrentRoadLabelZ() { return currentRoadLabelZ; }
    public static String getCurrentRoadSourcePath() { return currentRoadSourcePath; }

    public static synchronized void setCurrentRoadSourcePath(String path) {
        currentRoadSourcePath = path == null ? "" : path;
        // 持久化
        setRoadMeta(currentRoadName,
            Double.isFinite(currentRoadLabelX) ? currentRoadLabelX : null,
            Double.isFinite(currentRoadLabelZ) ? currentRoadLabelZ : null);
    }

    public static synchronized void setCurrentRoadName(String name) {
        setRoadMeta(name, Double.isFinite(currentRoadLabelX) ? currentRoadLabelX : null,
            Double.isFinite(currentRoadLabelZ) ? currentRoadLabelZ : null);
    }

    public static synchronized void setCurrentRoadLabel(double x, double z) {
        setRoadMeta(getCurrentRoadName(), x, z);
    }

    public static synchronized void resetRoadMeta() {
        currentRoadSourcePath = "";
        setRoadMeta("", null, null);
    }

    public static synchronized void setRoadMeta(String roadName, Double labelX, Double labelZ) {
        currentRoadName = roadName == null ? "" : roadName;
        currentRoadLabelX = labelX == null ? Double.NaN : labelX;
        currentRoadLabelZ = labelZ == null ? Double.NaN : labelZ;
        try {
            JsonObject obj = new JsonObject();
            obj.addProperty("roadName", currentRoadName);
            if (!currentRoadSourcePath.isEmpty()) obj.addProperty("sourcePath", currentRoadSourcePath);
            if (Double.isFinite(currentRoadLabelX)) obj.addProperty("labelX", currentRoadLabelX);
            if (Double.isFinite(currentRoadLabelZ)) obj.addProperty("labelZ", currentRoadLabelZ);
            Path file = getRoadMetaFile();
            if (file.getParent() != null) Files.createDirectories(file.getParent());
            try (Writer w = Files.newBufferedWriter(file, StandardCharsets.UTF_8)) {
                GSON.toJson(obj, w);
            }
        } catch (Exception ignored) {
        }
    }

    public static String getLastStatus() {
        if (System.currentTimeMillis() - lastStatusTime > 3000L) {
            return "";
        }
        return lastStatusMessage;
    }

    public static void setStatus(String msg) {
        lastStatusMessage = msg == null ? "" : msg;
        lastStatusTime = System.currentTimeMillis();
    }
}
