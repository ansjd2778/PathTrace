package path.tracing.client;

import java.util.List;
import net.minecraft.client.Minecraft;
import net.minecraft.world.entity.player.Player;
import path.tracing.PathTracing;

/**
 * 收费站自动识别：与现实一致——判断发生在「普通道路 A 与高速公路 B 的临界节点」。
 *
 *   上高速（A→B）→ 显示"进入 XX收费站"
 *   下高速（B→A）→ 显示"退出 XX高速收费站 · 扣款 ¥N"
 *
 * 收费区（编辑器里 type=toll 的区域）不作为触发条件，只用来确定"是哪个收费站"：
 * 收费站一般就建在临界节点上，所以取临界点所在的收费区名。
 *
 * 判定要点：
 *  - 只用水平距离找最近的道路段。存档里的节点常常没有 y（会退化成默认图层高度），
 *    而不同世界的地面高度差别很大，用高度过滤会导致永远识别不到。
 *  - 上高速要"在临界节点上"或"身处收费区内"才播报，避免与高速并排行驶时误报。
 *  - 提示只保留几秒；同一条消息短时间内不重复播报。
 */
public final class TollBoothTracker {

    /** 判定"在道路上"的水平容差（格）。 */
    private static final double ROAD_TOLERANCE = 12.0;
    /** 临界节点匹配容差（格）。 */
    private static final double NODE_TOLERANCE = 8.0;
    /** 单次位移上限：超过视为传送，不计入里程。 */
    private static final double MAX_STEP = 64.0;
    /** 有效行程门槛：距离与时长都太短的接触不播报扣款。 */
    private static final double MIN_TRIP_METERS = 5.0;
    private static final long MIN_TRIP_MS = 2000L;
    /** 提示保留时长：只显示几秒。 */
    private static final long MESSAGE_HOLD_MS = 4000L;
    /** 同一条消息的最小重复间隔，避免在临界点附近来回蹭时一直显示。 */
    private static final long REPEAT_GUARD_MS = 10000L;
    private static final int COLOR_ENTER = 0xFFFFD24A;
    private static final int COLOR_EXIT = 0xFFFF8A3D;

    private static volatile String message = "";
    private static volatile int messageColor = COLOR_ENTER;
    private static volatile long messageAt = 0L;
    private static String lastMessageText = "";

    private static double lastX = Double.NaN;
    private static double lastZ = Double.NaN;
    /** 最近一次身处收费区时的名称：用于给"进入"命名收费站。 */
    private static String lastSeenTollZone = "";
    /** 行程状态：在高速上时 activeHighway 非空。 */
    private static String activeHighway = "";
    private static double activeRate = 0.0;
    private static double drivenMeters = 0.0;
    private static long tripStartedAt = 0L;
    private static boolean onHighway = false;
    private static boolean diagnosticLogged = false;

    private TollBoothTracker() {}

    /** 当前该显示的提示；超过保留时长返回空串。 */
    public static String getMessage() {
        String current = message;
        if (current.isEmpty()) return "";
        return System.currentTimeMillis() - messageAt <= MESSAGE_HOLD_MS ? current : "";
    }

    public static int getMessageColor() {
        return messageColor;
    }

    /** 由客户端 tick 调用。任何异常都不允许影响游戏主循环与其它 HUD。 */
    public static void tick(Minecraft client) {
        try {
            tickInternal(client);
        } catch (Exception e) {
            PathTracing.LOGGER.warn("[TollBooth] 识别异常，已重置状态", e);
            clearTrip();
        }
    }

    private static void tickInternal(Minecraft client) {
        Player player = client == null ? null : client.player;
        if (player == null) {
            clearTrip();
            lastX = Double.NaN;
            lastZ = Double.NaN;
            return;
        }
        double px = player.getX(), pz = player.getZ();
        long now = System.currentTimeMillis();

        if (!diagnosticLogged) {
            diagnosticLogged = true;
            PathTracing.LOGGER.info("[TollBooth] 收费区 " + RoadDataLoader.loadTollZones().size()
                + " 个，道路段 " + RoadDataLoader.loadRoadSegments().size() + " 条");
        }

        // 记录当前所在的收费区（仅用于给收费站命名，不作触发条件）
        for (RoadDataLoader.TollZone zone : RoadDataLoader.loadTollZones()) {
            if (zone.contains(px, pz)) { lastSeenTollZone = zone.name; break; }
        }

        // 找最近的道路段（只看水平距离）
        RoadDataLoader.RoadSegment nearest = null;
        double nearestDist = Double.POSITIVE_INFINITY;
        for (RoadDataLoader.RoadSegment segment : RoadDataLoader.loadRoadSegments()) {
            double d = distanceToSegment(px, pz,
                segment.startX, segment.startZ, segment.endX, segment.endZ);
            if (d > ROAD_TOLERANCE || d >= nearestDist) continue;
            nearestDist = d;
            nearest = segment;
        }
        boolean nowOnHighway = nearest != null
            && nearest.level == RoadDataLoader.RoadLevel.HIGHWAY;

        if (nowOnHighway && !onHighway) {
            // 上高速
            String highway = displayName(nearest.roadName);
            activeHighway = highway.isEmpty() ? "高速公路" : highway;
            activeRate = nearest.tollRate > 0 ? nearest.tollRate : fallbackRate(activeHighway);
            drivenMeters = 0.0;
            tripStartedAt = now;
            // 只有在临界节点上、或身处收费区内，才认为这是"进入收费站"
            if (sharesBoundaryNode(px, pz, false) || !lastSeenTollZone.isEmpty()) {
                announce("进入 " + withStation(activeHighway, lastSeenTollZone), COLOR_ENTER);
            }
        } else if (!nowOnHighway && onHighway) {
            // 下高速
            endTrip(px, pz);
        }
        onHighway = nowOnHighway;

        accumulate(px, pz);
    }

    /** 下高速：播报"退出 某某高速 (某某收费站) · 扣款"。 */
    private static void endTrip(double px, double pz) {
        if (activeHighway.isEmpty()) return;
        boolean meaningful = drivenMeters >= MIN_TRIP_METERS
            || (tripStartedAt > 0 && System.currentTimeMillis() - tripStartedAt >= MIN_TRIP_MS);
        if (meaningful) {
            double fee = drivenMeters / 10.0 * activeRate;
            // 出口正好在收费区内则用该收费区名，否则只报高速名
            String station = "";
            for (RoadDataLoader.TollZone zone : RoadDataLoader.loadTollZones()) {
                if (zone.contains(px, pz)) { station = zone.name; break; }
            }
            announce("退出 " + withStation(activeHighway, station)
                + String.format(" · 扣款 ¥%.2f", fee), COLOR_EXIT);
        }
        clearTrip();
    }

    /**
     * 组装"某某高速 (某某收费站)"的提示名。
     * 没有可用站名时只显示高速名，不出现空括号。
     */
    private static String withStation(String highway, String stationName) {
        String name = highway == null || highway.isBlank() ? "高速公路" : highway.trim();
        if (stationName == null || stationName.isBlank()) return name;
        return name + " (" + tollStation(stationName) + ")";
    }

    private static void clearTrip() {
        activeHighway = "";
        activeRate = 0.0;
        drivenMeters = 0.0;
        tripStartedAt = 0L;
    }

    private static void accumulate(double px, double pz) {
        if (Double.isFinite(lastX) && Double.isFinite(lastZ) && !activeHighway.isEmpty()) {
            double step = Math.hypot(px - lastX, pz - lastZ);
            if (step > 0 && step <= MAX_STEP) drivenMeters += step;
        }
        lastX = px;
        lastZ = pz;
    }

    /** 临界节点判定：一类道路的端点与另一类道路的端点必须在玩家附近几乎重合。 */
    private static boolean sharesBoundaryNode(double px, double pz, boolean leavingHighway) {
        List<RoadDataLoader.RoadSegment> segments = RoadDataLoader.loadRoadSegments();
        double reach = NODE_TOLERANCE * 2;
        for (RoadDataLoader.RoadSegment a : segments) {
            if ((a.level == RoadDataLoader.RoadLevel.HIGHWAY) != leavingHighway) continue;
            for (int ai = 0; ai < 2; ai++) {
                double ax = ai == 0 ? a.startX : a.endX;
                double az = ai == 0 ? a.startZ : a.endZ;
                if (Math.hypot(ax - px, az - pz) > reach) continue;
                for (RoadDataLoader.RoadSegment b : segments) {
                    if ((b.level == RoadDataLoader.RoadLevel.HIGHWAY) == leavingHighway) continue;
                    for (int bi = 0; bi < 2; bi++) {
                        double bx = bi == 0 ? b.startX : b.endX;
                        double bz = bi == 0 ? b.startZ : b.endZ;
                        if (Math.hypot(ax - bx, az - bz) < NODE_TOLERANCE) return true;
                    }
                }
            }
        }
        return false;
    }

    /** 道路名可能带 "|" 分隔的附加信息，只取显示用的主名。 */
    private static String displayName(String raw) {
        if (raw == null) return "";
        return raw.split("\\|")[0].trim();
    }

    /** 收费站名：已经以"站"结尾就不再补"收费站"。 */
    private static String tollStation(String name) {
        if (name == null || name.isBlank()) return "收费站";
        String trimmed = name.trim();
        return trimmed.endsWith("站") ? trimmed : trimmed + "收费站";
    }

    /**
     * 兜底单价：跨层过渡段（匝道）身上没有单价，若在那种位置驶入高速，
     * 就用同名高速公路上任意一段的单价，避免按 0 计费。
     */
    private static double fallbackRate(String highwayName) {
        if (highwayName == null || highwayName.isEmpty()) return 0.0;
        for (RoadDataLoader.RoadSegment segment : RoadDataLoader.loadRoadSegments()) {
            if (segment.level == RoadDataLoader.RoadLevel.HIGHWAY
                    && highwayName.equals(displayName(segment.roadName)) && segment.tollRate > 0) {
                return segment.tollRate;
            }
        }
        return 0.0;
    }

    private static void announce(String text, int color) {
        String trimmed = text == null ? "" : text.trim();
        if (trimmed.isEmpty()) return;
        long now = System.currentTimeMillis();
        // 同一条消息短时间内不重复播报，避免在临界点附近蹭来蹭去时一直显示
        if (trimmed.equals(lastMessageText) && now - messageAt < REPEAT_GUARD_MS) return;
        lastMessageText = trimmed;
        message = trimmed;
        messageColor = color;
        messageAt = now;
    }

    private static double distanceToSegment(double px, double pz,
                                             double ax, double az, double bx, double bz) {
        double dx = bx - ax, dz = bz - az;
        double lenSq = dx * dx + dz * dz;
        if (lenSq <= 1e-9) return Math.hypot(px - ax, pz - az);
        double t = ((px - ax) * dx + (pz - az) * dz) / lenSq;
        t = Math.max(0.0, Math.min(1.0, t));
        return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
    }
}
