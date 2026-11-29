package path.tracing.client;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.fabricmc.loader.api.FabricLoader;
import net.minecraft.client.Minecraft;
import net.minecraft.core.BlockPos;
import net.minecraft.util.Tuple;
import path.tracing.PathTracing;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/** Optional, reflection-only reader for MTR 3.x client data. */
final class MtrDataReader {
    private static final boolean INSTALLED = FabricLoader.getInstance().isModLoaded("mtr");

    /**
     * 重建发生在客户端线程（必须如此：读取的是游戏内 MTR 数据结构），所以耗时直接吃掉帧预算。
     * 早期版本每秒无条件重建一次，即使没人读结果也会卡顿；现在改为按需 + 反射缓存。
     * 频率再降一档：地图类数据 3 秒刷新一次完全够用，而卡顿频率直接降到 1/3。
     */
    private static final long REBUILD_INTERVAL_MS = 3000L;
    /** Without a request for this long the periodic rebuild stops entirely. */
    private static final long DEMAND_WINDOW_MS = 5000L;
    /**
     * 超过这个耗时就把真实代价写进日志。原来定为 50ms，结果 10~30ms 的"每次一卡"
     * 完全不会被记录，导致无法定位。降到 8ms 便于直接用日志衡量（因为无法在会话内测帧率）。
     */
    private static final long SLOW_REBUILD_WARN_MS = 8L;
    private static final long SLOW_REBUILD_WARN_INTERVAL_MS = 10000L;
    private static final Class<?>[] NO_PARAMETERS = new Class<?>[0];

    private static final Map<String, Field> FIELD_CACHE = new ConcurrentHashMap<>();
    private static final Map<String, Method> METHOD_CACHE = new ConcurrentHashMap<>();

    private static volatile JsonObject snapshot = unavailable("MTR 模组未安装");
    private static volatile long lastDemandAt;
    private static volatile long lastBuildAt;
    private static volatile boolean buildRequested = true;
    private static long lastSlowWarnAt;
    /** 上一次重建的实际耗时（毫秒），用于自适应退避。 */
    private static volatile long lastRebuildMs;

    private MtrDataReader() {}

    static void init() {
        if (!INSTALLED) return;
        snapshot = unavailable("等待 MTR 同步铁路数据");
        ClientTickEvents.END_CLIENT_TICK.register(client -> {
            if (client.level == null) return;
            long now = System.currentTimeMillis();
            // 自适应退避：按上一次实测耗时拉长间隔，把重建占用压在约 1% 帧预算内。
            // 注意 MtrNavigationData 每 5 tick 就会 getSnapshot() 一次，所以"需求"永远存在，
            // 单靠按需门控挡不住——真正决定卡顿频率的是这个间隔。
            long minInterval = Math.max(REBUILD_INTERVAL_MS, lastRebuildMs * 60L);
            if (!buildRequested) {
                if (now - lastDemandAt > DEMAND_WINDOW_MS) return;
                if (now - lastBuildAt < minInterval) return;
            }
            buildRequested = false;
            lastBuildAt = now;
            long startedAt = System.nanoTime();
            long elapsedMs = -1L;
            try {
                snapshot = readSnapshot(client);
                elapsedMs = (System.nanoTime() - startedAt) / 1_000_000L;
            } catch (Exception e) {
                snapshot = unavailable("读取 MTR 数据失败: " + e.getClass().getSimpleName());
                PathTracing.LOGGER.warn("[PathTracing] 读取 MTR 数据失败", e);
            }
            if (elapsedMs >= SLOW_REBUILD_WARN_MS) warnSlowRebuild(elapsedMs);
            if (elapsedMs > 0) lastRebuildMs = elapsedMs;
        });
    }

    /**
     * Latest snapshot, treated as read-only by every caller. Requesting it keeps the periodic rebuild
     * alive and never copies the tree, because a deep copy of a large network cost a full allocation
     * per HTTP poll.
     */
    static JsonObject getSnapshot() {
        long now = System.currentTimeMillis();
        lastDemandAt = now;
        if (now - lastBuildAt >= REBUILD_INTERVAL_MS) buildRequested = true;
        return snapshot;
    }

    private static void warnSlowRebuild(long elapsedMs) {
        long now = System.currentTimeMillis();
        if (now - lastSlowWarnAt < SLOW_REBUILD_WARN_INTERVAL_MS) return;
        lastSlowWarnAt = now;
        JsonObject current = snapshot;
        int railEdges = current.has("rails") && current.get("rails").isJsonArray()
            ? current.getAsJsonArray("rails").size() : 0;
        PathTracing.LOGGER.warn("[PathTracing] MTR 快照重建占用客户端线程 {} ms（轨道边 {} 条），"
            + "已按需重建；若仍持续出现请反馈此日志", elapsedMs, railEdges);
    }

    private static JsonObject readSnapshot(Minecraft client) throws Exception {
        Class<?> clientData = Class.forName("mtr.client.ClientData");
        Set<?> stations = copySet(clientData.getField("STATIONS").get(null));
        Set<?> platforms = copySet(clientData.getField("PLATFORMS").get(null));
        Set<?> routes = copySet(clientData.getField("ROUTES").get(null));
        Set<?> trains = copySet(clientData.getField("TRAINS").get(null));
        Map<?, ?> rails = Map.copyOf((Map<?, ?>) clientData.getField("RAILS").get(null));
        Map<?, ?> schedulesForPlatform = Map.copyOf((Map<?, ?>) clientData.getField("SCHEDULES_FOR_PLATFORM").get(null));
        Object cache = clientData.getField("DATA_CACHE").get(null);
        Map<?, ?> platformToStation = Map.copyOf((Map<?, ?>) field(cache, "platformIdToStation"));

        JsonArray routeJson = new JsonArray();
        Set<String> navigableStationIds = new HashSet<>();
        Set<String> highSpeedStationIds = new HashSet<>();
        Set<Long> navigablePlatformIds = new HashSet<>();
        Set<Long> navigableRouteIds = new HashSet<>();
        Map<String, JsonArray> stationRouteIds = new HashMap<>();
        for (Object route : routes) {
            if (!isTrain(route) || booleanField(route, "isHidden") || !isNavigableRoute(route)) continue;
            JsonObject item = namedItem(route);
            String routeType = String.valueOf(field(route, "routeType"));
            item.addProperty("routeType", routeType);
            item.addProperty("circularState", String.valueOf(field(route, "circularState")));
            String routeId = idString(route);
            navigableRouteIds.add(Long.parseLong(routeId));
            JsonArray stops = new JsonArray();
            for (Object routePlatform : (Iterable<?>) field(route, "platformIds")) {
                JsonObject stop = new JsonObject();
                long platformId = numberField(routePlatform, "platformId").longValue();
                navigablePlatformIds.add(platformId);
                stop.addProperty("platformId", Long.toString(platformId));
                Object station = platformToStation.get(platformId);
                if (station != null) {
                    String stationId = idString(station);
                    stop.addProperty("stationId", stationId);
                    navigableStationIds.add(stationId);
                    if ("HIGH_SPEED".equals(routeType)) highSpeedStationIds.add(stationId);
                    stationRouteIds.computeIfAbsent(stationId, ignored -> new JsonArray()).add(routeId);
                }
                Object destinationValue = field(routePlatform, "customDestination");
                if (destinationValue instanceof String destination && !destination.isBlank()) {
                    stop.addProperty("customDestination", destination);
                }
                stops.add(stop);
            }
            item.add("stops", stops);
            routeJson.add(item);
        }

        JsonArray stationJson = new JsonArray();
        JsonObject currentStation = null;
        long currentStationArea = Long.MAX_VALUE;
        int playerX = client.player == null ? 0 : client.player.blockPosition().getX();
        int playerZ = client.player == null ? 0 : client.player.blockPosition().getZ();
        for (Object station : stations) {
            if (!isTrain(station)) continue;
            String stationId = idString(station);
            if (!navigableStationIds.contains(stationId)) continue;
            JsonObject item = namedItem(station);
            item.addProperty("zone", numberField(station, "zone").intValue());
            item.add("routeIds", stationRouteIds.getOrDefault(stationId, new JsonArray()));
            Tuple<?, ?> corner1 = (Tuple<?, ?>) field(station, "corner1");
            Tuple<?, ?> corner2 = (Tuple<?, ?>) field(station, "corner2");
            if (corner1 != null && corner2 != null) {
                int x1 = ((Number) corner1.getA()).intValue(), z1 = ((Number) corner1.getB()).intValue();
                int x2 = ((Number) corner2.getA()).intValue(), z2 = ((Number) corner2.getB()).intValue();
                int minX = Math.min(x1, x2), minZ = Math.min(z1, z2);
                int maxX = Math.max(x1, x2), maxZ = Math.max(z1, z2);
                item.addProperty("minX", minX);
                item.addProperty("minZ", minZ);
                item.addProperty("maxX", maxX);
                item.addProperty("maxZ", maxZ);
                boolean containsPlayer = client.player != null
                    && playerX >= minX && playerX <= maxX && playerZ >= minZ && playerZ <= maxZ;
                item.addProperty("containsPlayer", containsPlayer);
                long area = (long) (maxX - minX + 1) * (maxZ - minZ + 1);
                if (containsPlayer && area < currentStationArea) {
                    currentStation = item;
                    currentStationArea = area;
                }
            }
            addPosition(item, (BlockPos) method(station, "getCenter").invoke(station));
            stationJson.add(item);
        }

        JsonArray platformJson = new JsonArray();
        long scheduleDetectedAt = System.currentTimeMillis();
        for (Object platform : platforms) {
            if (!isTrain(platform)) continue;
            long id = numberField(platform, "id").longValue();
            if (!navigablePlatformIds.contains(id)) continue;
            JsonObject item = namedItem(platform);
            Object station = platformToStation.get(id);
            if (station != null) item.addProperty("stationId", idString(station));
            addPosition(item, (BlockPos) method(platform, "getMidPos").invoke(platform));
            List<JsonObject> upcomingArrivals = new ArrayList<>();
            Object scheduleSet = schedulesForPlatform.get(id);
            if (scheduleSet instanceof Set<?> schedules) {
                for (Object schedule : copySet(schedules)) {
                    long arrivalMillis = numberField(schedule, "arrivalMillis").longValue();
                    long routeId = numberField(schedule, "routeId").longValue();
                    if (arrivalMillis < scheduleDetectedAt || !navigableRouteIds.contains(routeId)) continue;
                    JsonObject arrival = new JsonObject();
                    arrival.addProperty("arrivalMillis", arrivalMillis);
                    arrival.addProperty("secondsUntilArrival", Math.max(0,
                        (long) Math.ceil((arrivalMillis - scheduleDetectedAt) / 1000.0)));
                    arrival.addProperty("routeId", Long.toString(routeId));
                    arrival.addProperty("trainCars", numberField(schedule, "trainCars").intValue());
                    arrival.addProperty("currentStationIndex", numberField(schedule, "currentStationIndex").intValue());
                    upcomingArrivals.add(arrival);
                }
            }
            upcomingArrivals.sort(Comparator.comparingLong(arrival -> arrival.get("arrivalMillis").getAsLong()));
            JsonArray arrivals = new JsonArray();
            Map<String, Integer> arrivalsPerRoute = new HashMap<>();
            for (JsonObject arrival : upcomingArrivals) {
                String routeId = arrival.get("routeId").getAsString();
                int retained = arrivalsPerRoute.getOrDefault(routeId, 0);
                if (retained >= 4) continue;
                arrivals.add(arrival);
                arrivalsPerRoute.put(routeId, retained + 1);
                if (arrivals.size() >= 64) break;
            }
            item.add("upcomingArrivals", arrivals);
            item.addProperty("nextArrivalDetected", !upcomingArrivals.isEmpty());
            if (!upcomingArrivals.isEmpty()) item.add("nextArrival", upcomingArrivals.get(0).deepCopy());
            platformJson.add(item);
        }

        JsonArray railJson = new JsonArray();
        Set<String> seenRails = new HashSet<>();
        for (Map.Entry<?, ?> startEntry : rails.entrySet()) {
            BlockPos start = (BlockPos) startEntry.getKey();
            if (!(startEntry.getValue() instanceof Map<?, ?> connections)) continue;
            for (Map.Entry<?, ?> endEntry : connections.entrySet()) {
                BlockPos end = (BlockPos) endEntry.getKey();
                Object rail = endEntry.getValue();
                if (!"TRAIN".equals(String.valueOf(field(rail, "transportMode")))) continue;
                String a = positionKey(start), b = positionKey(end);
                String key = a.compareTo(b) <= 0 ? a + ":" + b : b + ":" + a;
                if (!seenRails.add(key)) continue;
                JsonObject item = new JsonObject();
                item.add("start", position(start));
                item.add("end", position(end));
                item.addProperty("length", ((Number) method(rail, "getLength").invoke(rail)).doubleValue());
                item.addProperty("railType", String.valueOf(field(rail, "railType")));
                railJson.add(item);
            }
        }

        JsonArray trainJson = new JsonArray();
        for (Object train : trains) {
            try {
                if (!isTrain(train)) continue;
                JsonObject item = new JsonObject();
                item.addProperty("id", idString(train));
                item.addProperty("trainId", String.valueOf(field(train, "trainId")));
                item.addProperty("speed", ((Number) method(train, "getSpeed").invoke(train)).doubleValue());
                item.addProperty("doorValue", ((Number) method(train, "getDoorValue").invoke(train)).doubleValue());
                item.addProperty("elapsedDwellTicks", ((Number) method(train, "getElapsedDwellTicks").invoke(train)).doubleValue());
                item.addProperty("totalDwellTicks", ((Number) method(train, "getTotalDwellTicks").invoke(train)).intValue());
                item.addProperty("currentStationIndex", ((Number) method(train, "getCurrentStationIndex").invoke(train)).intValue());
                item.addProperty("playerRiding", client.player != null
                    && (Boolean) method(train, "isPlayerRiding", net.minecraft.world.entity.player.Player.class)
                        .invoke(train, client.player));
                addRelatedId(item, "routeId", method(train, "getThisRoute").invoke(train));
                addRelatedId(item, "nextRouteId", method(train, "getNextRoute").invoke(train));
                addRelatedId(item, "stationId", method(train, "getThisStation").invoke(train));
                addRelatedId(item, "nextStationId", method(train, "getNextStation").invoke(train));
                addRelatedId(item, "lastStationId", method(train, "getLastStation").invoke(train));
                trainJson.add(item);
            } catch (Exception ignored) {
                // A partially synchronized train must not invalidate the entire MTR snapshot.
            }
        }

        JsonObject result = new JsonObject();
        result.addProperty("ok", true);
        result.addProperty("installed", true);
        result.addProperty("ready", routeJson.size() > 0);
        result.addProperty("source", "mtr-client-data-3.x");
        result.addProperty("networkType", "TRAIN_NAVIGABLE");
        result.addProperty("railGeometryRouteScoped", false);
        result.addProperty("updatedAt", System.currentTimeMillis());
        result.addProperty("scheduleDetectedAt", scheduleDetectedAt);
        result.add("stations", stationJson);
        result.add("platforms", platformJson);
        result.add("routes", routeJson);
        result.add("rails", railJson);
        result.add("trains", trainJson);
        JsonObject playerLocation = new JsonObject();
        playerLocation.addProperty("available", client.player != null);
        playerLocation.addProperty("insideNavigableTrainStation", currentStation != null);
        playerLocation.addProperty("insideHighSpeedStation", currentStation != null
            && highSpeedStationIds.contains(currentStation.get("id").getAsString()));
        if (client.player != null) addPosition(playerLocation, client.player.blockPosition());
        if (currentStation != null) playerLocation.add("station", currentStation.deepCopy());
        result.add("playerLocation", playerLocation);
        return result;
    }

    private static JsonObject namedItem(Object value) throws Exception {
        JsonObject item = new JsonObject();
        item.addProperty("id", idString(value));
        item.addProperty("name", String.valueOf(field(value, "name")));
        item.addProperty("color", String.format("#%06X", numberField(value, "color").intValue() & 0xFFFFFF));
        return item;
    }

    private static boolean isTrain(Object value) throws Exception {
        return "TRAIN".equals(String.valueOf(field(value, "transportMode")));
    }

    private static boolean isNavigableRoute(Object route) throws Exception {
        String routeType = String.valueOf(field(route, "routeType"));
        return "HIGH_SPEED".equals(routeType) || "NORMAL".equals(routeType) || "LIGHT_RAIL".equals(routeType);
    }

    private static Set<?> copySet(Object value) {
        return Set.copyOf((Set<?>) value);
    }

    private static Object field(Object value, String name) throws Exception {
        return cachedField(value.getClass(), name).get(value);
    }

    /** Reflection metadata lookups are resolved once per class and field instead of once per read. */
    private static Field cachedField(Class<?> type, String name) throws NoSuchFieldException {
        String key = type.getName() + '#' + name;
        Field cached = FIELD_CACHE.get(key);
        if (cached != null) return cached;
        Field resolved = type.getField(name);
        FIELD_CACHE.put(key, resolved);
        return resolved;
    }

    private static Number numberField(Object value, String name) throws Exception {
        return (Number) field(value, name);
    }

    private static String idString(Object value) throws Exception {
        return Long.toString(numberField(value, "id").longValue());
    }

    private static boolean booleanField(Object value, String name) throws Exception {
        return (Boolean) field(value, name);
    }

    private static Method method(Object value, String name) throws Exception {
        return cachedMethod(value.getClass(), name, NO_PARAMETERS);
    }

    private static Method method(Object value, String name, Class<?>... parameterTypes) throws Exception {
        return cachedMethod(value.getClass(), name, parameterTypes);
    }

    private static Method cachedMethod(Class<?> type, String name, Class<?>[] parameterTypes)
            throws NoSuchMethodException {
        StringBuilder key = new StringBuilder(type.getName()).append('#').append(name);
        for (Class<?> parameterType : parameterTypes) key.append(',').append(parameterType.getName());
        String cacheKey = key.toString();
        Method cached = METHOD_CACHE.get(cacheKey);
        if (cached != null) return cached;
        Method resolved = type.getMethod(name, parameterTypes);
        METHOD_CACHE.put(cacheKey, resolved);
        return resolved;
    }

    private static void addRelatedId(JsonObject item, String property, Object value) throws Exception {
        if (value != null) item.addProperty(property, idString(value));
    }

    private static void addPosition(JsonObject item, BlockPos position) {
        item.add("position", position(position));
    }

    private static JsonObject position(BlockPos position) {
        JsonObject item = new JsonObject();
        item.addProperty("x", position.getX());
        item.addProperty("y", position.getY());
        item.addProperty("z", position.getZ());
        return item;
    }

    private static String positionKey(BlockPos position) {
        return position.getX() + "," + position.getY() + "," + position.getZ();
    }

    private static JsonObject unavailable(String message) {
        JsonObject result = new JsonObject();
        result.addProperty("ok", true);
        result.addProperty("installed", INSTALLED);
        result.addProperty("ready", false);
        result.addProperty("networkType", "HIGH_SPEED");
        result.addProperty("message", message);
        result.add("stations", new JsonArray());
        result.add("platforms", new JsonArray());
        result.add("routes", new JsonArray());
        result.add("rails", new JsonArray());
        result.add("trains", new JsonArray());
        JsonObject playerLocation = new JsonObject();
        playerLocation.addProperty("available", false);
        playerLocation.addProperty("insideNavigableTrainStation", false);
        playerLocation.addProperty("insideHighSpeedStation", false);
        result.add("playerLocation", playerLocation);
        return result;
    }
}
