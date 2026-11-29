package path.tracing.client;

import net.fabricmc.api.EnvType;
import net.fabricmc.api.Environment;
import path.tracing.PathTracing;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * 导航路线数据模型。
 * 接收网页端推送的导航路线，供 NavRouteHudRenderer 渲染使用。
 */
@Environment(EnvType.CLIENT)
public class NavRouteData {

    /** 路线途经点 */
    public static final class RoutePoint {
        public final double x, y, z;
        public RoutePoint(double x, double y, double z) { this.x = x; this.y = y; this.z = z; }
        public RoutePoint(double x, double z) { this(x, Double.NaN, z); }
    }

    /** 转弯方向 */
    public enum TurnDirection {
        LEFT, STRAIGHT, RIGHT,
        BRIDGE_UP, BRIDGE_DOWN, TUNNEL_ENTER, TUNNEL_EXIT,
        RAMP_LEFT, RAMP_RIGHT, RAMP_STRAIGHT
    }

    /** 转弯指令：下一个转弯方向和距离 */
    public static final class TurnInstruction {
        public final TurnDirection direction;
        /** 距此转弯的格子数 */
        public final int blocksAhead;
        public final int pointIndex;
        public TurnInstruction(TurnDirection dir, int blocks, int pointIndex) {
            this.direction = dir; this.blocksAhead = blocks; this.pointIndex = pointIndex;
        }
    }

    // ---- 导航状态 ----
    private static volatile boolean active = false;
    private static final List<RoutePoint> points = new CopyOnWriteArrayList<>();
    /** 只读视图：原先每次 getPoints() 都复制整份列表，而渲染每帧要取两次。 */
    private static final List<RoutePoint> pointsView = Collections.unmodifiableList(points);
    /** 路线内容版本号：setRoute / clear 时递增，供渲染层缓存失效使用。 */
    private static volatile long revision = 0;
    private static final List<TurnInstruction> turns = new CopyOnWriteArrayList<>();
    private static final List<List<RoutePoint>> arrivalAreas = new ArrayList<>();
    private static volatile String destination = "";
    private static volatile int speedLimit = 50;
    private static volatile double totalDistance = 0;
    /** points 中真正沿道路中心线行驶的首尾索引；两侧可为接驳段。 */
    private static volatile int roadStartIndex = 0;
    private static volatile int roadEndIndex = 0;
    /** True when turns were derived from actual road transitions by the web router. */
    private static volatile boolean turnsAuthoritative = false;

    // ---- 实时转弯追踪 ----
    /** 下一个转弯在 points 中的索引，-1 表示无转弯或已到达 */
    private static volatile int nextTurnPointIndex = -1;
    /** 下一个转弯方向 */
    private static volatile TurnDirection nextTurnDirection = TurnDirection.STRAIGHT;

    // ---- 玩家移动追踪 ----
    private static double lastTrackX = Double.NaN, lastTrackZ = Double.NaN;
    private static long lastTrackTime = 0;
    private static double smoothedSpeed = 5.6;

    /** 当前已走过的最后一个路点索引 */
    private static volatile int passedIndex = 0;
    /** 玩家在道路路线上的实时投影片段与片段内进度。 */
    private static volatile int currentSegmentIndex = 0;
    private static volatile double currentSegmentT = 0.0;

    public static boolean isActive() { return active; }

    public static List<RoutePoint> getPoints() {
        return pointsView;
    }

    /** 路线内容版本号；每次 setRoute / clear 递增。 */
    public static long getRevision() {
        return revision;
    }

    public static List<TurnInstruction> getTurns() {
        return Collections.unmodifiableList(new ArrayList<>(turns));
    }

    public static String getDestination() { return destination; }

    public static int getSpeedLimit() { return speedLimit; }

    public static double getTotalDistance() { return totalDistance; }

    public static int getRoadStartIndex() { return roadStartIndex; }

    public static int getRoadEndIndex() { return roadEndIndex; }

    public static int getPassedIndex() { return passedIndex; }

    public static double getSmoothedSpeed() { return smoothedSpeed; }

    /** 下一个转弯的路点索引，-1 表示前方无转弯 */
    public static int getNextTurnPointIndex() { return nextTurnPointIndex; }

    /** 下一个转弯的方向 */
    public static TurnDirection getNextTurnDirection() { return nextTurnDirection; }

    // ==================== 路线设置 ====================

    public static synchronized void setRoute(List<RoutePoint> newPoints,
                                              List<TurnInstruction> newTurns,
                                              String dest, int speed, double totalDist,
                                              int newRoadStartIndex, int newRoadEndIndex,
                                              boolean newTurnsAuthoritative,
                                              List<List<RoutePoint>> newArrivalAreas) {
        points.clear();
        points.addAll(newPoints);
        turns.clear();
        turns.addAll(newTurns);
        arrivalAreas.clear();
        for (List<RoutePoint> area : newArrivalAreas) {
            arrivalAreas.add(new ArrayList<>(area));
        }
        destination = dest == null ? "" : dest;
        speedLimit = speed;
        totalDistance = totalDist;
        int lastIndex = Math.max(0, newPoints.size() - 1);
        roadStartIndex = Math.max(0, Math.min(newRoadStartIndex, lastIndex));
        roadEndIndex = Math.max(roadStartIndex, Math.min(newRoadEndIndex, lastIndex));
        turnsAuthoritative = newTurnsAuthoritative;
        // 网页导航页每隔几秒就会用"玩家当前位置"重新规划并重新推送同一条路线
        // （日志里可见 /api/nav/route 每 3 秒一次，且首个点一直在变）。
        // 如果每次都把进度清零，导航就会永远显示"路线起点那条路 + 全程剩余距离"，
        // 例如走完 G5 与 S204 却一路显示"沿 S204 行驶 2.8km"。
        // 因此按"离玩家最近的点"重新锚定进度；首次规划（无历史位置）时仍是 0。
        int anchor = 0;
        if (!Double.isNaN(lastTrackX) && !Double.isNaN(lastTrackZ) && !points.isEmpty()) {
            double bestD = Double.MAX_VALUE;
            for (int i = 0; i < points.size(); i++) {
                RoutePoint p = points.get(i);
                double d = (p.x - lastTrackX) * (p.x - lastTrackX)
                    + (p.z - lastTrackZ) * (p.z - lastTrackZ);
                if (d < bestD) { bestD = d; anchor = i; }
            }
        }
        passedIndex = anchor;
        currentSegmentIndex = anchor;
        currentSegmentT = 0.0;
        active = !newPoints.isEmpty();
        lastTrackX = Double.NaN;
        lastTrackZ = Double.NaN;
        lastTrackTime = 0;
        // 不再重置 smoothedSpeed：重新推送沿途会持续发生，重置会让车速永远回到默认值。
        revision++;
        // 预计算下一个转弯（从重新锚定的位置开始）
        recomputeNextTurn(anchor);
        PathTracing.LOGGER.info("[NavRoute] setRoute: points=" + newPoints.size()
            + " active=" + active + " dest=" + dest + " speed=" + speed);
    }

    public static synchronized void clear() {
        active = false;
        points.clear();
        turns.clear();
        arrivalAreas.clear();
        destination = "";
        speedLimit = 50;
        totalDistance = 0;
        roadStartIndex = 0;
        roadEndIndex = 0;
        turnsAuthoritative = false;
        passedIndex = 0;
        currentSegmentIndex = 0;
        currentSegmentT = 0.0;
        nextTurnPointIndex = -1;
        nextTurnDirection = TurnDirection.STRAIGHT;
        revision++;
    }

    // ==================== 转弯检测（从路点计算） ====================

    /**
     * 从指定索引之后扫描路点，找到第一个转弯。
     * 判断标准：归一化叉积 sin(angle) > 0.5 且 cos(angle) < 0.866（即转角 > 30°）
     * cross > 0 → 右转，cross < 0 → 左转
     */
    private static void recomputeNextTurn(int fromIndex) {
        nextTurnPointIndex = -1;
        nextTurnDirection = TurnDirection.STRAIGHT;
        for (TurnInstruction turn : turns) {
            boolean justEnteredTurnSegment = turn.pointIndex == fromIndex
                && fromIndex >= 0 && fromIndex + 1 < points.size()
                && currentSegmentT * dist(points.get(fromIndex).x, points.get(fromIndex).z,
                    points.get(fromIndex + 1).x, points.get(fromIndex + 1).z) <= 3.0;
            if ((turn.pointIndex > fromIndex || justEnteredTurnSegment)
                    && turn.pointIndex < points.size()) {
                nextTurnPointIndex = turn.pointIndex;
                nextTurnDirection = turn.direction;
                return;
            }
        }
        // An empty/exhausted authoritative list is meaningful: do not mistake
        // a bend within the same road for a junction turn.
        if (turnsAuthoritative) return;
        for (int i = Math.max(roadStartIndex + 1, fromIndex + 1); i < roadEndIndex; i++) {
            RoutePoint prev = points.get(i - 1);
            RoutePoint cur = points.get(i);
            RoutePoint nxt = points.get(i + 1);
            double dx1 = cur.x - prev.x, dz1 = cur.z - prev.z;
            double dx2 = nxt.x - cur.x, dz2 = nxt.z - cur.z;
            double cross = dx1 * dz2 - dz1 * dx2;
            double dot = dx1 * dx2 + dz1 * dz2;
            double len1 = Math.sqrt(dx1 * dx1 + dz1 * dz1);
            double len2 = Math.sqrt(dx2 * dx2 + dz2 * dz2);
            if (len1 < 0.5 || len2 < 0.5) continue;
            double sinAngle = cross / (len1 * len2);
            double cosAngle = dot / (len1 * len2);
            // 转角 > 30° 才算转弯
            if (Math.abs(sinAngle) < 0.5 || cosAngle > 0.866) continue;
            nextTurnPointIndex = i;
            // cross > 0: 右转 (顺时针), cross < 0: 左转 (逆时针)
            nextTurnDirection = cross > 0 ? TurnDirection.RIGHT : TurnDirection.LEFT;
            return;
        }
    }

    // ==================== tick 更新 ====================

    public static synchronized void tick(double px, double py, double pz) {
        if (!active || points.isEmpty()) return;

        // 到达判定必须针对最终目标点，而不是道路中心线的最后一个节点。
        // 这样目的地位于建筑内或道路外的短接入段末端时也能自动结束导航。
        RoutePoint destinationPoint = points.get(points.size() - 1);
        boolean arrived = arrivalAreas.isEmpty()
            ? dist3D(px, py, pz, destinationPoint) <= 5.0
            : isInsideOrNearArrivalArea(px, pz, 2.0);
        if (arrived) {
            active = false;
            passedIndex = points.size() - 1;
            nextTurnPointIndex = -1;
            nextTurnDirection = TurnDirection.STRAIGHT;
            return;
        }

        // ---- 更新平滑速度 ----
        long now = System.currentTimeMillis();
        if (!Double.isNaN(lastTrackX)) {
            double dt = (now - lastTrackTime) / 1000.0;
            if (dt > 0.05 && dt < 10.0) {
                double dist = Math.sqrt((px - lastTrackX) * (px - lastTrackX)
                    + (pz - lastTrackZ) * (pz - lastTrackZ));
                if (dist > 0.001) {
                    smoothedSpeed = smoothedSpeed * 0.8 + dist / dt * 0.2;
                }
            }
        }
        lastTrackX = px;
        lastTrackZ = pz;
        lastTrackTime = now;

        // ---- 根据玩家在路线折线上的实时投影更新进度，可前进也可后退 ----
        updateRouteProgress(px, pz);
    }

    private static void updateRouteProgress(double px, double pz) {
        RouteProgress progress = findClosestRouteProgress(px, pz);
        // 容差原来是 12 格（144 = 12²）。实测在宽路/弯道上玩家离中心线 14 格就超出容差，
        // 进度会直接冻结在上一个索引，于是隧道提示、路名、距离全部停更。
        // 近处优先（findClosestRouteProgress 会先扫当前索引附近的窗口），
        // 因此把容差放宽到 64 格是安全的，并且保证进度始终跟着玩家走。
        if (progress != null && progress.distanceSq <= 4096.0) {
            currentSegmentIndex = progress.segmentIndex;
            currentSegmentT = progress.t;
            passedIndex = currentSegmentIndex;
            if (currentSegmentIndex == points.size() - 2 && currentSegmentT >= 0.999) {
                passedIndex = points.size() - 1;
            }
            recomputeNextTurn(passedIndex);
        }

        if (passedIndex >= points.size() - 1) {
            nextTurnPointIndex = -1;
            nextTurnDirection = TurnDirection.STRAIGHT;
        }
    }

    // ==================== 距离计算 ====================

    /** 计算两点间的欧几里得距离 */
    private static double dist(double x1, double z1, double x2, double z2) {
        return Math.sqrt((x2 - x1) * (x2 - x1) + (z2 - z1) * (z2 - z1));
    }

    private static final class RouteProgress {
        final int segmentIndex;
        final double t, distanceSq;

        RouteProgress(int segmentIndex, double t, double distanceSq) {
            this.segmentIndex = segmentIndex;
            this.t = t;
            this.distanceSq = distanceSq;
        }
    }

    private static RouteProgress findClosestRouteProgress(double px, double pz) {
        int localStart = Math.max(0, currentSegmentIndex - 2);
        int localEnd = Math.min(points.size() - 1, currentSegmentIndex + 4);
        RouteProgress local = findClosestRouteProgress(px, pz, localStart, localEnd);
        if (local != null && local.distanceSq <= 144.0) return local;
        return findClosestRouteProgress(px, pz, 0, points.size() - 1);
    }

    private static RouteProgress findClosestRouteProgress(double px, double pz,
                                                           int start, int endExclusive) {
        RouteProgress best = null;
        int end = Math.min(endExclusive, points.size() - 1);
        for (int i = Math.max(0, start); i < end; i++) {
            RoutePoint a = points.get(i), b = points.get(i + 1);
            double dx = b.x - a.x, dz = b.z - a.z;
            double lenSq = dx * dx + dz * dz;
            if (lenSq < 1e-9) continue;
            double t = ((px - a.x) * dx + (pz - a.z) * dz) / lenSq;
            t = Math.max(0.0, Math.min(1.0, t));
            double projX = a.x + dx * t, projZ = a.z + dz * t;
            double ddx = px - projX, ddz = pz - projZ;
            double distanceSq = ddx * ddx + ddz * ddz;
            int currentGap = Math.abs(i - currentSegmentIndex);
            int bestGap = best == null ? Integer.MAX_VALUE : Math.abs(best.segmentIndex - currentSegmentIndex);
            if (best == null || distanceSq < best.distanceSq - 1e-6
                    || (Math.abs(distanceSq - best.distanceSq) <= 1e-6 && currentGap < bestGap)) {
                best = new RouteProgress(i, t, distanceSq);
            }
        }
        return best;
    }

    /**
     * 计算玩家到下一个转弯的沿路线距离（格）。
     * 若无转弯，返回玩家到终点的距离。
     */
    public static synchronized int getBlocksToNextTurn(double px, double pz) {
        if (!active || points.isEmpty()) return 0;
        updateRouteProgress(px, pz);
        int endIdx = points.size() - 1;
        int targetIdx = (nextTurnPointIndex >= 0 && nextTurnPointIndex < points.size())
            ? nextTurnPointIndex : endIdx;

        int segmentIdx = Math.max(0,
            Math.min(currentSegmentIndex, Math.max(0, points.size() - 2)));
        if (targetIdx <= segmentIdx) return 0;

        RoutePoint segStart = points.get(segmentIdx);
        RoutePoint segEnd = points.get(segmentIdx + 1);
        double projectedX = segStart.x + (segEnd.x - segStart.x) * currentSegmentT;
        double projectedZ = segStart.z + (segEnd.z - segStart.z) * currentSegmentT;
        double projectedY = NumberIsFinite(segStart.y) && NumberIsFinite(segEnd.y)
            ? segStart.y + (segEnd.y - segStart.y) * currentSegmentT : Double.NaN;
        double d = routeDist(projectedX, projectedY, projectedZ, segEnd);
        for (int i = segmentIdx + 1; i < targetIdx; i++) {
            RoutePoint start = points.get(i);
            d += routeDist(start.x, start.y, start.z, points.get(i + 1));
        }
        return (int) Math.round(d);
    }

    private static boolean NumberIsFinite(double value) {
        return !Double.isNaN(value) && !Double.isInfinite(value);
    }

    private static double dist3D(double x, double y, double z, RoutePoint point) {
        double dx = point.x - x, dz = point.z - z;
        double dy = NumberIsFinite(point.y) ? point.y - y : 0.0;
        return Math.sqrt(dx * dx + dy * dy + dz * dz);
    }

    private static double routeDist(double x, double y, double z, RoutePoint point) {
        double dx = point.x - x, dz = point.z - z;
        double dy = NumberIsFinite(y) && NumberIsFinite(point.y) ? point.y - y : 0.0;
        return Math.sqrt(dx * dx + dy * dy + dz * dz);
    }

    private static boolean isInsideOrNearArrivalArea(double x, double z, double margin) {
        double marginSq = margin * margin;
        for (List<RoutePoint> polygon : arrivalAreas) {
            if (polygon.size() < 3) continue;
            boolean inside = false;
            for (int i = 0, j = polygon.size() - 1; i < polygon.size(); j = i++) {
                RoutePoint a = polygon.get(i), b = polygon.get(j);
                if ((a.z > z) != (b.z > z)
                        && x < (b.x - a.x) * (z - a.z) / (b.z - a.z) + a.x) {
                    inside = !inside;
                }
                if (pointToSegmentDistSq(x, z, a.x, a.z, b.x, b.z) <= marginSq) return true;
            }
            if (inside) return true;
        }
        return false;
    }

    private static double pointToSegmentDistSq(double px, double pz,
                                                double ax, double az, double bx, double bz) {
        double dx = bx - ax, dz = bz - az;
        double lenSq = dx * dx + dz * dz;
        if (lenSq < 1e-9) return (px - ax) * (px - ax) + (pz - az) * (pz - az);
        double t = ((px - ax) * dx + (pz - az) * dz) / lenSq;
        t = Math.max(0.0, Math.min(1.0, t));
        double x = ax + dx * t, z = az + dz * t;
        return (px - x) * (px - x) + (pz - z) * (pz - z);
    }
}
