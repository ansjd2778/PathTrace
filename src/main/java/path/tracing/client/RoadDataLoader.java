package path.tracing.client;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import net.fabricmc.api.EnvType;
import net.fabricmc.api.Environment;
import path.tracing.PathTracing;

import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.stream.Stream;

/**
 * 仅从模组存档槽中加载道路段数据，供导航 HUD 使用。
 */
@Environment(EnvType.CLIENT)
public class RoadDataLoader {

    /** 道路等级 */
    public enum RoadLevel {
        HIGHWAY,          // 高速公路（最高等级，预留高速费/ETC）
        EXPRESSWAY,       // 快速公路
        STRATEGIC_ROUTE,  // 干线
        REGULAR_ROAD,     // 普通
        LANE;             // 小巷

        public static RoadLevel from(String s) {
            if (s == null) return REGULAR_ROAD;
            switch (s.toUpperCase()) {
                case "HIGHWAY": return HIGHWAY;
                case "EXPRESSWAY": return EXPRESSWAY;
                case "STRATEGIC_ROUTE": return STRATEGIC_ROUTE;
                case "LANE": return LANE;
                default: return REGULAR_ROAD;
            }
        }
    }

    /** 道路段：起点+终点+等级+车道数 */
    public static class RoadSegment {
        public final double startX, startZ;
        public final double endX, endZ;
        public final String roadName;
        public final RoadLevel level;
        public final int laneCount;
        public final double roadWidth;
        public final int speedLimit;
        public final String elevationLayer;
        /** 空间类型（REQ-220）：TUNNEL/UNDERGROUND/GROUND/ELEVATED/RAMP；elevationLayer 只决定视图图层。 */
        public final String roadType;
        public final double startY, endY;
        public final boolean crossLayer;
        /** 跨层连接的模式："RAMP" 匝道 / "GENERAL" 通用；普通道路为空串。 */
        public String transitionMode = "";
        public final boolean oneWay;
        /** 高速费单价（元 / 10 米）；只有高速公路有意义，其它道路为 0。 */
        public final double tollRate;

        public RoadSegment(double sx, double sz, double ex, double ez,
                           String name, RoadLevel level, int laneCount, double roadWidth, int speedLimit,
                           String elevationLayer, String roadType, double startY, double endY,
                           boolean crossLayer, boolean oneWay, double tollRate) {
            this.startX = sx; this.startZ = sz;
            this.endX = ex; this.endZ = ez;
            this.roadName = name;
            this.level = level;
            this.laneCount = laneCount;
            this.roadWidth = roadWidth > 0 ? roadWidth : Math.max(1, laneCount) * 3.0;
            this.speedLimit = speedLimit;
            this.elevationLayer = normalizeViewLayer(elevationLayer);
            this.roadType = normalizeRoadType(roadType);
            this.startY = startY;
            this.endY = endY;
            this.crossLayer = crossLayer;
            this.oneWay = oneWay;
            this.tollRate = tollRate > 0 ? tollRate : 0.0;
        }
    }

    /** 收费区（收费站范围）：编辑器里 type=toll 的闭合区域。 */
    public static class TollZone {
        public final String name;
        private final double[] x;
        private final double[] z;

        public TollZone(String name, double[] x, double[] z) {
            this.name = name == null || name.isBlank() ? "收费站" : name;
            this.x = x;
            this.z = z;
        }

        /** 射线法：点是否落在该收费区内。 */
        public boolean contains(double px, double pz) {
            if (x.length < 3 || z.length < 3) return false;
            boolean inside = false;
            for (int i = 0, j = x.length - 1; i < x.length; j = i++) {
                if ((z[i] > pz) != (z[j] > pz)
                        && px < (x[j] - x[i]) * (pz - z[i]) / (z[j] - z[i]) + x[i]) {
                    inside = !inside;
                }
            }
            return inside;
        }
    }

    /** 导航地图建筑轮廓。一个复杂建筑可由多个轮廓组成。 */
    public static class BuildingShape {
        public final String name;
        public final String type;
        public final double[] x;
        public final double[] z;

        public BuildingShape(String name, String type, double[] x, double[] z) {
            this.name = name;
            this.type = type;
            this.x = x;
            this.z = z;
        }
    }

    private static volatile List<RoadSegment> cached = Collections.emptyList();
    private static volatile List<BuildingShape> cachedBuildings = Collections.emptyList();
    private static volatile List<TollZone> cachedTollZones = Collections.emptyList();
    private static volatile boolean loaded = false;
    /** 道路缓存版本号：每次 refresh() 递增，供渲染层缓存失效使用。 */
    private static volatile long revision = 0;
    private static final AtomicBoolean preloadInProgress = new AtomicBoolean(false);
    private static final ExecutorService PRELOAD_EXECUTOR = Executors.newSingleThreadExecutor(r -> {
        Thread thread = new Thread(r, "PathTracing-RoadDataLoader");
        thread.setDaemon(true);
        return thread;
    });

    /** HUD 只读取内存缓存；首次加载由后台线程完成，避免阻塞渲染线程。 */
    public static List<RoadSegment> loadRoadSegments() {
        if (!loaded) preload();
        return cached;
    }

    /** 启动时后台预载一次。后续存档变更会由 Web 工作线程显式刷新。 */
    public static void preload() {
        if (loaded || !preloadInProgress.compareAndSet(false, true)) return;
        PRELOAD_EXECUTOR.execute(() -> {
            try {
                refresh();
            } finally {
                preloadInProgress.set(false);
            }
        });
    }

    /** 强制刷新。调用方必须位于非渲染线程。 */
    public static synchronized List<RoadSegment> refresh() {
        List<RoadSegment> roads = loadRoadsInternal();
        cached = Collections.unmodifiableList(new ArrayList<>(roads));
        loaded = true;
        revision++;
        return cached;
    }

    /** 当前道路缓存版本号；每次 refresh() 递增。 */
    public static long getRevision() {
        return revision;
    }

    public static List<BuildingShape> loadBuildingShapes() {
        loadRoadSegments();
        return cachedBuildings;
    }

    /** 收费区（收费站范围）缓存；HUD 用它来判断是否进入收费站并取名。 */
    public static List<TollZone> loadTollZones() {
        loadRoadSegments();
        return cachedTollZones;
    }

    private static List<RoadSegment> loadRoadsInternal() {
        List<RoadSegment> out = new ArrayList<>();
        List<BuildingShape> buildings = new ArrayList<>();
        List<TollZone> tollZones = new ArrayList<>();

        // 唯一数据源：模组存档槽中的编辑器工作区。
        loadFromSaveSlots(out, buildings, tollZones);

        Map<String, RoadSegment> unique = new LinkedHashMap<>();
        for (RoadSegment seg : out) {
            String key = seg.elevationLayer + "|" + seg.roadName + "|" + seg.startX
                + "|" + seg.startZ + "|" + seg.startY + "|" + seg.endX + "|" + seg.endZ
                + "|" + seg.endY + "|" + seg.crossLayer + "|" + seg.oneWay;
            key += "|" + seg.speedLimit;
            unique.putIfAbsent(key, seg);
        }
        out.clear();
        out.addAll(unique.values());
        cachedBuildings = Collections.unmodifiableList(new ArrayList<>(buildings));
        cachedTollZones = Collections.unmodifiableList(new ArrayList<>(tollZones));

        PathTracing.LOGGER.info("[RoadData] 已加载 " + out.size() + " 条道路段");
        return out;
    }

    /** 从编辑器存档槽加载道路（仅加载时间最新的存档） */
    private static void loadFromSaveSlots(List<RoadSegment> out, List<BuildingShape> buildings,
                                          List<TollZone> tollZones) {
        Path saveSlotsDir = Paths.get("config", "path-tracing", "save_slots")
            .toAbsolutePath().normalize();
        if (!Files.isDirectory(saveSlotsDir)) {
            PathTracing.LOGGER.info("[RoadData] 存档槽目录不存在: " + saveSlotsDir);
            return;
        }
        // 找到 time 值最大的存档文件（时间最新）
        Path newest = null;
        long newestTime = 0;
        String activeWorldId = PathTracingWebServer.activeWorldId();
        try (Stream<Path> files = Files.list(saveSlotsDir)) {
            for (Path f : files.filter(f -> f.toString().endsWith(".json")).toArray(Path[]::new)) {
                // REQ-014：只采信上传产生的 SUB_ 存档，AUTO_ 不参与最新版竞争
                if (!f.getFileName().toString().startsWith("SUB_")) continue;
                JsonObject doc;
                try (InputStream is = Files.newInputStream(f);
                     InputStreamReader r = new InputStreamReader(is, StandardCharsets.UTF_8)) {
                    JsonElement root = JsonParser.parseReader(r);
                    if (!root.isJsonObject()) {
                        throw new IllegalStateException("存档根节点不是对象: " + f.getFileName());
                    }
                    doc = root.getAsJsonObject();
                } catch (Exception e) {
                    // REQ-018：单个坏档导致整世界不可用，不静默跳过
                    throw new IllegalStateException("存档解析失败: " + f.getFileName(), e);
                }
                if (doc.has("status") && !"APPROVED".equals(doc.get("status").getAsString())) continue;
                // REQ-039：按世界标识隔离，只取当前世界的主干
                String docWorld = doc.has("worldId") && !doc.get("worldId").isJsonNull()
                    ? doc.get("worldId").getAsString() : "";
                if (!activeWorldId.isEmpty() && !activeWorldId.equals(docWorld)) continue;
                // REQ-223：无签名存档一律忽略，不进游戏
                if (!doc.has("signature") || doc.get("signature").isJsonNull()) continue;
                if (doc.has("time")) {
                    long t = doc.get("time").getAsLong();
                    if (t > newestTime) {
                        newestTime = t;
                        newest = f;
                    }
                }
            }
        } catch (IllegalStateException e) {
            throw e;
        } catch (Exception e) {
            PathTracing.LOGGER.error("[RoadData] 扫描存档槽失败", e);
            throw new IllegalStateException("扫描存档槽失败", e);
        }
        if (newest != null) {
            PathTracing.LOGGER.info("[RoadData] 加载最新存档: " + newest.getFileName() + " (time=" + newestTime + ")");
            loadSaveSlotFile(newest, out, buildings, tollZones);
        }
    }

    private static void loadSaveSlotFile(Path file, List<RoadSegment> out,
                                         List<BuildingShape> buildings, List<TollZone> tollZones) {
        try (InputStream is = Files.newInputStream(file);
             InputStreamReader r = new InputStreamReader(is, StandardCharsets.UTF_8)) {
            JsonElement root = JsonParser.parseReader(r);
            if (!root.isJsonObject()) return;
            JsonObject doc = root.getAsJsonObject();
            JsonObject snapshot = doc.getAsJsonObject("snapshot");
            if (snapshot == null) return;

            // 解析节点坐标（跳过 null/非对象节点）
            JsonArray nodes = snapshot.getAsJsonArray("nodes");
            if (nodes == null) nodes = new JsonArray();
            double[] nodeX = new double[nodes.size()];
            double[] nodeZ = new double[nodes.size()];
            double[] nodeY = new double[nodes.size()];
            String[] nodeLayer = new String[nodes.size()];
            for (int i = 0; i < nodes.size(); i++) {
                JsonElement el = nodes.get(i);
                if (el == null || el.isJsonNull() || !el.isJsonObject()) {
                    nodeX[i] = Double.NaN; // 标记无效节点
                    nodeZ[i] = Double.NaN;
                    nodeY[i] = Double.NaN;
                    nodeLayer[i] = "GROUND";
                    continue;
                }
                JsonObject node = el.getAsJsonObject();
                JsonElement xe = node.get("x");
                JsonElement ze = node.get("z");
                nodeX[i] = (xe != null && !xe.isJsonNull()) ? xe.getAsDouble() : Double.NaN;
                nodeZ[i] = (ze != null && !ze.isJsonNull()) ? ze.getAsDouble() : Double.NaN;
                JsonElement ye = node.get("y");
                nodeY[i] = (ye != null && !ye.isJsonNull()) ? ye.getAsDouble() : Double.NaN;
                nodeLayer[i] = node.has("elevationLayer")
                    ? normalizeViewLayer(node.get("elevationLayer").getAsString()) : "GROUND";
            }

            // 解析道路
            JsonArray roads = snapshot.getAsJsonArray("roads");
            if (roads == null) roads = new JsonArray();
            for (JsonElement el : roads) {
                if (!el.isJsonObject()) continue;
                JsonObject road = el.getAsJsonObject();

                // 跳过不可见的道路
                if (road.has("visible") && !road.get("visible").getAsBoolean()) continue;

                String name = road.has("name") ? road.get("name").getAsString() : "道路";
                RoadLevel level = RoadLevel.REGULAR_ROAD;
                if (road.has("level") && !road.get("level").isJsonNull()) {
                    level = RoadLevel.from(road.get("level").getAsString());
                }
                int lanes = 2;
                if (road.has("lanes")) {
                    lanes = road.get("lanes").getAsInt();
                }
                int speedLimit = (road.has("speed") && road.get("speed").getAsInt() > 0
                    && road.get("speed").getAsInt() <= 240)
                    ? road.get("speed").getAsInt() : defaultSpeedLimit(level);
                double roadWidth = road.has("roadWidth") && road.get("roadWidth").getAsDouble() > 0
                    ? road.get("roadWidth").getAsDouble() : Math.max(1, lanes) * 3.0;
                String elevationLayer = road.has("elevationLayer")
                    ? normalizeViewLayer(road.get("elevationLayer").getAsString()) : "GROUND";
                String roadType = road.has("roadType")
                    ? normalizeRoadType(road.get("roadType").getAsString()) : "GROUND";
                boolean oneWay = road.has("oneWay") && road.get("oneWay").getAsBoolean();
                boolean reverse = oneWay && road.has("oneWayDirection")
                    && "REVERSE".equalsIgnoreCase(road.get("oneWayDirection").getAsString());
                double tollRate = road.has("tollRate") && !road.get("tollRate").isJsonNull()
                    ? Math.max(0.0, road.get("tollRate").getAsDouble()) : 0.0;
                // 匝道模式现在是道路自身的元信息（匝道是独立的一条道路），不再是跨层连接的属性
                boolean isRamp = "RAMP".equals(roadType);

                JsonArray indices = road.getAsJsonArray("pointIndices");
                if (indices == null || indices.size() < 2) continue;
                boolean closed = road.has("closed") && road.get("closed").getAsBoolean()
                    && indices.size() >= 3;

                int segmentCount = closed ? indices.size() : indices.size() - 1;
                int segmentStart = out.size();
                for (int i = 0; i < segmentCount; i++) {
                    int idx0 = indices.get(i).getAsInt();
                    int idx1 = indices.get((i + 1) % indices.size()).getAsInt();
                    if (idx0 < 0 || idx1 < 0 || idx0 >= nodeX.length || idx1 >= nodeX.length) continue;
                    if (Double.isNaN(nodeX[idx0]) || Double.isNaN(nodeX[idx1])) continue;
                    int startIndex = reverse ? idx1 : idx0;
                    int endIndex = reverse ? idx0 : idx1;
                    // 逐段图层取"起点节点的图层"：这样一条道路跨地上/地下时，
                    // 导航能在交界处识别出图层变化（进入/退出隧道、上/下高架）。
                    String startLayer = startIndex < nodeLayer.length ? nodeLayer[startIndex] : elevationLayer;
                    if (Double.isNaN(nodeY[startIndex]) || Double.isNaN(nodeY[endIndex])) {
                        throw new IllegalStateException("节点缺少 Y 坐标: 道路 " + name);
                    }
                    out.add(new RoadSegment(
                        nodeX[startIndex], nodeZ[startIndex],
                        nodeX[endIndex], nodeZ[endIndex],
                        name, level, lanes, roadWidth, speedLimit, startLayer, roadType,
                        nodeY[startIndex], nodeY[endIndex], false, oneWay,
                        tollRate));
                }
                if (isRamp) {
                    // 该道路生成的所有路段都标记为匝道，导航据此说"出匝道"而不是"往XX方向走"
                    for (int k = segmentStart; k < out.size(); k++) out.get(k).transitionMode = "RAMP";
                }

            }

            JsonArray globalConnections = snapshot.getAsJsonArray("connections");
            if (globalConnections != null) {
                for (JsonElement ec : globalConnections) {
                    if (!ec.isJsonObject()) continue;
                    JsonObject pair = ec.getAsJsonObject();
                    if (!pair.has("a") || !pair.has("b")) continue;
                    String connectionLayer = pair.has("elevationLayer")
                        ? normalizeElevationLayer(pair.get("elevationLayer").getAsString()) : "GROUND";
                    boolean crossLayer = (pair.has("crossLayer") && pair.get("crossLayer").getAsBoolean())
                        || (pair.has("kind") && "LAYER_TRANSITION".equals(pair.get("kind").getAsString()));
                    // 跨层连接系统已废弃：旧存档里的紫色跨层段直接忽略，不再生成任何路段
                    if (crossLayer) continue;
                    int a = pair.get("a").getAsInt();
                    int b = pair.get("b").getAsInt();
                    String fromLayer = crossLayer && pair.has("fromLayer")
                        ? normalizeViewLayer(pair.get("fromLayer").getAsString())
                        : (a >= 0 && a < nodeLayer.length ? nodeLayer[a] : connectionLayer);
                    String toLayer = crossLayer && pair.has("toLayer")
                        ? normalizeViewLayer(pair.get("toLayer").getAsString())
                        : (b >= 0 && b < nodeLayer.length ? nodeLayer[b] : fromLayer);
                    RoadLevel transitionLevel = pair.has("level")
                        ? RoadLevel.from(pair.get("level").getAsString()) : RoadLevel.LANE;
                    int transitionLanes = pair.has("lanes") ? Math.max(1, pair.get("lanes").getAsInt()) : 1;
                    int transitionSpeed = (pair.has("speed") && pair.get("speed").getAsInt() > 0)
                        ? pair.get("speed").getAsInt() : defaultSpeedLimit(transitionLevel);
                    double transitionWidth = pair.has("roadWidth") && pair.get("roadWidth").getAsDouble() > 0
                        ? pair.get("roadWidth").getAsDouble() : transitionLanes * 3.0;
                    addConnectionSegment(out, nodeX, nodeY, nodeZ,
                        a, b, "", transitionLevel, transitionLanes, fromLayer, toLayer, true,
                        transitionSpeed, transitionWidth);
                    // 连接模式（匝道/通用）必须带到道路段上，否则导航无从区分"出匝道"与"往XX方向走"
                    String transitionMode = pair.has("transitionMode")
                        ? pair.get("transitionMode").getAsString() : "GENERAL";
                    if (!out.isEmpty()) out.get(out.size() - 1).transitionMode = transitionMode;
                }
            }

            JsonArray savedBuildings = snapshot.getAsJsonArray("savedBuildings");
            if (savedBuildings != null) {
                for (JsonElement buildingElement : savedBuildings) {
                    if (!buildingElement.isJsonObject()) continue;
                    JsonObject building = buildingElement.getAsJsonObject();
                    String buildingName = building.has("name")
                        ? building.get("name").getAsString() : "建筑";
                    String buildingType = building.has("type")
                        ? building.get("type").getAsString() : "GENERAL";
                    JsonArray rectangles = building.getAsJsonArray("rectangles");
                    boolean addedRectangle = false;
                    if (rectangles != null) {
                        for (JsonElement rectangleElement : rectangles) {
                            if (!rectangleElement.isJsonObject()) continue;
                            JsonObject rectangle = rectangleElement.getAsJsonObject();
                            if (!rectangle.has("x1") || !rectangle.has("z1")
                                    || !rectangle.has("x2") || !rectangle.has("z2")) continue;
                            double x1 = rectangle.get("x1").getAsDouble();
                            double z1 = rectangle.get("z1").getAsDouble();
                            double x2 = rectangle.get("x2").getAsDouble();
                            double z2 = rectangle.get("z2").getAsDouble();
                            buildings.add(new BuildingShape(buildingName, buildingType,
                                new double[]{x1, x2, x2, x1},
                                new double[]{z1, z1, z2, z2}));
                            addedRectangle = true;
                        }
                    }
                    if (!addedRectangle) {
                        addBuildingBorder(buildings, buildingName, buildingType,
                            building.getAsJsonArray("border"));
                    }
                }
            }

            // 收费区：编辑器里 type=toll 的区域，用于"进入某某收费站"的自动识别
            JsonArray savedDistricts = snapshot.getAsJsonArray("savedDistricts");
            if (savedDistricts != null) {
                for (JsonElement districtElement : savedDistricts) {
                    if (!districtElement.isJsonObject()) continue;
                    JsonObject district = districtElement.getAsJsonObject();
                    if (!district.has("type") || district.get("type").isJsonNull()) continue;
                    if (!"toll".equalsIgnoreCase(district.get("type").getAsString())) continue;
                    JsonArray border = district.getAsJsonArray("border");
                    if (border == null || border.size() < 3) continue;
                    List<Double> zoneXs = new ArrayList<>();
                    List<Double> zoneZs = new ArrayList<>();
                    for (JsonElement pointElement : border) {
                        if (!pointElement.isJsonObject()) continue;
                        JsonObject point = pointElement.getAsJsonObject();
                        if (!point.has("x") || !point.has("z")) continue;
                        zoneXs.add(point.get("x").getAsDouble());
                        zoneZs.add(point.get("z").getAsDouble());
                    }
                    if (zoneXs.size() < 3) continue;
                    double[] zoneX = new double[zoneXs.size()];
                    double[] zoneZ = new double[zoneZs.size()];
                    for (int i = 0; i < zoneXs.size(); i++) {
                        zoneX[i] = zoneXs.get(i);
                        zoneZ[i] = zoneZs.get(i);
                    }
                    String zoneName = district.has("name") && !district.get("name").isJsonNull()
                        ? district.get("name").getAsString() : "收费站";
                    tollZones.add(new TollZone(zoneName, zoneX, zoneZ));
                }
            }
        } catch (Exception e) {
            PathTracing.LOGGER.error("[RoadData] 加载存档槽文件失败: " + file, e);
        }
    }

    private static void addBuildingBorder(List<BuildingShape> buildings, String name,
                                          String type, JsonArray border) {
        if (border == null || border.size() < 3) return;
        List<Double> xs = new ArrayList<>();
        List<Double> zs = new ArrayList<>();
        for (JsonElement pointElement : border) {
            if (!pointElement.isJsonObject()) continue;
            JsonObject point = pointElement.getAsJsonObject();
            if (!point.has("x") || !point.has("z")) continue;
            double x = point.get("x").getAsDouble();
            double z = point.get("z").getAsDouble();
            if (!xs.isEmpty() && Math.abs(xs.get(xs.size() - 1) - x) < 1e-6
                    && Math.abs(zs.get(zs.size() - 1) - z) < 1e-6) continue;
            xs.add(x);
            zs.add(z);
        }
        if (xs.size() > 3 && Math.abs(xs.get(0) - xs.get(xs.size() - 1)) < 1e-6
                && Math.abs(zs.get(0) - zs.get(zs.size() - 1)) < 1e-6) {
            xs.remove(xs.size() - 1);
            zs.remove(zs.size() - 1);
        }
        if (xs.size() < 3) return;
        double[] x = new double[xs.size()];
        double[] z = new double[zs.size()];
        for (int i = 0; i < xs.size(); i++) {
            x[i] = xs.get(i);
            z[i] = zs.get(i);
        }
        buildings.add(new BuildingShape(name, type, x, z));
    }

    private static void addConnectionSegment(List<RoadSegment> out, double[] nodeX, double[] nodeY,
                                             double[] nodeZ, int a, int b, String name,
                                             RoadLevel level, int lanes, String elevationLayer) {
        addConnectionSegment(out, nodeX, nodeY, nodeZ, a, b, name, level, lanes, elevationLayer, false);
    }

    private static void addConnectionSegment(List<RoadSegment> out, double[] nodeX, double[] nodeY,
                                             double[] nodeZ, int a, int b, String name,
                                             RoadLevel level, int lanes, String elevationLayer,
                                             boolean crossLayer) {
        addConnectionSegment(out, nodeX, nodeY, nodeZ, a, b, name, level, lanes,
            elevationLayer, elevationLayer, crossLayer, defaultSpeedLimit(level));
    }

    private static void addConnectionSegment(List<RoadSegment> out, double[] nodeX, double[] nodeY,
                                             double[] nodeZ, int a, int b, String name,
                                             RoadLevel level, int lanes, String elevationLayer,
                                             String endElevationLayer, boolean crossLayer,
                                             int speedLimit) {
        addConnectionSegment(out, nodeX, nodeY, nodeZ, a, b, name, level, lanes,
            elevationLayer, endElevationLayer, crossLayer, speedLimit, Math.max(1, lanes) * 3.0);
    }

    private static void addConnectionSegment(List<RoadSegment> out, double[] nodeX, double[] nodeY,
                                             double[] nodeZ, int a, int b, String name,
                                             RoadLevel level, int lanes, String elevationLayer,
                                             String endElevationLayer, boolean crossLayer,
                                             int speedLimit, double roadWidth) {
        if (a < 0 || b < 0 || a >= nodeX.length || b >= nodeX.length || a == b) return;
        if (Double.isNaN(nodeX[a]) || Double.isNaN(nodeX[b])) return;
        if (Double.isNaN(nodeY[a]) || Double.isNaN(nodeY[b])) return;
        String viewLayer = normalizeViewLayer(elevationLayer);
        String endViewLayer = normalizeViewLayer(endElevationLayer);
        String connType = !"GROUND".equals(viewLayer) ? viewLayer
            : (!"GROUND".equals(endViewLayer) ? endViewLayer : "GROUND");
        out.add(new RoadSegment(nodeX[a], nodeZ[a], nodeX[b], nodeZ[b], name, level, lanes, roadWidth, speedLimit,
            viewLayer, normalizeRoadType(connType), nodeY[a], nodeY[b], crossLayer, false, 0.0));
    }

    /**
     * 空间类型词表（REQ-220）：5 值人工指定，非法值直接拒绝。
     * 与等级解耦，不再由 Y 或图层推导；旧的匝道布尔开关已废弃，匝道改由 RAMP 类型表达。
     */
    private static final java.util.Set<String> ROAD_TYPES =
        java.util.Set.of("TUNNEL", "UNDERGROUND", "GROUND", "ELEVATED", "RAMP");

    /** 视图图层（REQ-006）：宽松判定，非法值回落 GROUND；不参与类型判定。 */
    private static String normalizeViewLayer(String layer) {
        if (layer == null || layer.isBlank()) return "GROUND";
        String n = layer.trim().toUpperCase(java.util.Locale.ROOT);
        if ("UNDERGROUND".equals(n) || "ELEVATED".equals(n) || "TUNNEL".equals(n)) return n;
        return "GROUND";
    }

    /** 类型归一（REQ-220）：委托五值严格判定，保留独立入口名以示与视图图层分离。 */
    private static String normalizeRoadType(String type) {
        return normalizeElevationLayer(type);
    }

    private static String normalizeElevationLayer(String layer) {
        if (layer == null || layer.isBlank()) return "GROUND";
        String normalized = layer.trim().toUpperCase(java.util.Locale.ROOT);
        switch (normalized) {
            case "TUNNEL": return "TUNNEL";
            case "UNDERGROUND": return "UNDERGROUND";
            case "GROUND": return "GROUND";
            case "ELEVATED": return "ELEVATED";
            case "RAMP": return "RAMP";
            default:
                throw new IllegalArgumentException("不支持的道路类型: " + layer);
        }
    }

    private static int defaultSpeedLimit(RoadLevel level) {
        switch (level) {
            case HIGHWAY: return 120;
            case EXPRESSWAY: return 80;
            case STRATEGIC_ROUTE: return 60;
            case LANE: return 20;
            default: return 40;
        }
    }

}
