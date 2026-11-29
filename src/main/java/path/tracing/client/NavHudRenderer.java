package path.tracing.client;

import com.mojang.blaze3d.systems.RenderSystem;
import com.mojang.blaze3d.vertex.PoseStack;
import com.mojang.math.Vector3f;
import net.fabricmc.api.EnvType;
import net.fabricmc.api.Environment;
import net.fabricmc.fabric.api.client.rendering.v1.HudRenderCallback;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.GuiComponent;
import net.minecraft.network.chat.TextComponent;
import net.minecraft.world.entity.player.Player;
import path.tracing.PathTracing;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * 左上角导航 HUD：4×2 个 16×16 方格 (64×32格)，面板 135×约95
 * 核心：玩家局部原点 + 分别X/Z渲染范围 + 旋转不变形 + 零空隙
 */
@Environment(EnvType.CLIENT)
public class NavHudRenderer {

    private static volatile boolean visible = true;
    private static volatile boolean railwayPanelMode = false;

    static void setVisible(boolean value) { visible = value; }

    public static void toggle() {
        visible = !visible;
        HudVisibilitySettings.setNavHudVisible(visible);
    }

    public static void toggleDisplayMode() {
        railwayPanelMode = !railwayPanelMode;
    }

    /** 放大地图比例尺（+1档，宽+2格，高+1格），宽高比保持2:1 */
    public static void zoomIn() {
        WORLD_W += GRID_STEP_WORLD;
        WORLD_H += GRID_STEP_WORLD_H;
    }

    /** 缩小地图比例尺（-1档），最小为2×4格 */
    public static void zoomOut() {
        if (WORLD_W > WORLD_W_MIN) {
            WORLD_W -= GRID_STEP_WORLD;
            WORLD_H -= GRID_STEP_WORLD_H;
        }
    }

    // ==================== 尺寸：可调比例尺 ====================
    // 默认 2×4 格（64×32 方块），宽高比始终 2:1，16 方块一格
    private static final int PANEL_W  = 135;
    private static final int PAD      = 2;
    private static final int HEADER_H = 30;
    private static final int MAP_W    = PANEL_W - PAD * 2;  // 131
    private static final int MAP_H    = MAP_W / 2;           // 65 (2:1)
    private static final int FOOTER_H = 9;
    private static final int PANEL_H  = HEADER_H + MAP_H + FOOTER_H + PAD * 2;
    private static final double WORLD_W_MIN = 64.0; // 最小 2×4 格
    private static final double WORLD_H_MIN = 32.0;
    private static final double GRID_STEP_WORLD = 32.0; // 每档 +2 格宽(32方块)
    private static final double GRID_STEP_WORLD_H = 16.0; // 每档 +1 格高(16方块)
    private static volatile double WORLD_W = WORLD_W_MIN;
    private static volatile double WORLD_H = WORLD_H_MIN;
    private static final int GRID_STEP = 16;

    // ==================== 颜色 ====================
    private static final int BG_PANEL       = 0xE6222430;
    private static final int BG_MAP         = 0xFFF0F4FA;
    private static final int MAP_BORDER     = 0xFFC8CDD4;
    private static final int GRID_LINE      = 0x30A0B0C0;
    private static final int GRID_BOLD      = 0x5090A0B4;

    private static final int RD_HIGHWAY     = 0xFFFFFFFF;
    private static final int RD_EXPRESSWAY  = 0xFFE6A817;
    private static final int RD_STRATEGIC   = 0xFFF5D76E;
    private static final int RD_REGULAR     = 0xFFFFFFFF;
    private static final int RD_LANE        = 0xFFDDDDDD;
    // 高速公路与普通道路同色同描边：之前用的橙红会被误看成"出错的路线"
    private static final int RD_EDGE_HWY    = 0xFF30343B;
    private static final int RD_EDGE_EXP    = 0x8CD29614;
    private static final int RD_EDGE_STR    = 0x59C8A028;
    private static final int RD_EDGE_REG    = 0xFF30343B;
    private static final int RD_UNDERGROUND = 0x88717B89;
    private static final int RD_ELEV_SHADOW = 0x55202B3A;
    private static final int RD_CROSS_LAYER = 0xFFAE56FF;
    private static final int RD_ONE_WAY_ARROW = 0xFFFFD400;
    private static final int RD_ONE_WAY_ARROW_EDGE = 0xFFFFFFFF;

    private static final int BLD_SHADOW     = 0x30202B3A;
    private static final int BLD_SIDE_LIGHT = 0xFFB8C1CC;
    private static final int BLD_SIDE_DARK  = 0xFFA0AAB7;
    private static final int BLD_TOP        = 0xFFDCE2E9;
    private static final int BLD_OUTLINE    = 0xFF8995A4;

    private static final int ROUTE_GREEN      = 0xFF22C55E;
    private static final int ROUTE_GREEN_GLOW = 0x4022C55E;
    private static final int DASH_RED         = 0xFFFF3C3C;
    private static final int PLAYER_GREEN     = 0xFF00C853;

    private static final int TEXT_WHITE  = 0xFFE8ECF1;
    private static final int TEXT_GRAY   = 0xFF94A3B8;
    private static final int TEXT_GREEN  = 0xFF22C55E;
    private static final int TEXT_ORANGE = 0xFFF59E0B;
    /** 导航目的地（第二层小字）的蓝色，与网页导航的主色一致。 */
    private static final int TEXT_BLUE   = 0xFF2F7DF6;
    private static final int SPEED_RED   = 0xFFDC2626;
    private static final int SPEED_BG    = 0xFFFFFFFF;

    private static final double[] speedHistory = new double[20];
    private static int speedHistoryIdx = 0;
    private static int speedHistoryCount = 0;

    // ---- 道路分桶（性能）----
    /**
     * 高度层绘制序有 3 档；等级绘制序有 5 档（小巷/一般/干线/快速公路/高速公路）。
     * 这两个常量必须与 drawRoads 的双层循环保持一致：等级绘制序一旦超出
     * ROAD_BUCKET_PRIORITIES，新等级就会既进不了桶、也不在循环范围内，被静默漏画。
     */
    private static final int ROAD_BUCKET_ELEVATIONS = 3;
    private static final int ROAD_BUCKET_PRIORITIES = 5;
    /** 12 个桶，桶内保持缓存列表原顺序；复用以免每帧分配。 */
    private static final List<List<RoadDataLoader.RoadSegment>> roadBuckets = new ArrayList<>();
    private static final List<RoadDataLoader.RoadSegment> oneWayRoads = new ArrayList<>();

    // ---- 路线段 → 匹配道路 的缓存（性能）----
    /**
     * 原先每个路线段每帧都要全量扫描一次道路，且投影阶段与绘制阶段各扫一次，
     * 复杂度 O(路线段 × 道路)。这里缓存的是"匹配结果"本身，匹配算法一字未改；
     * 路线版本或道路版本任一变化即整表失效。
     */
    private static long roadMatchRouteRevision = -1L;
    private static long roadMatchRoadRevision = -1L;
    private static int roadMatchYBucket = Integer.MIN_VALUE;
    private static final Map<Integer, Optional<RoadDataLoader.RoadSegment>> roadMatchCache = new HashMap<>();

    // ---- 沿路线累计距离的缓存（性能）----
    private static double[] routePrefixDist = new double[0];
    private static long routePrefixRevision = -1L;

    // ---- 建筑绘制复用缓冲（性能）----
    private static int[] buildingBaseX = new int[0];
    private static int[] buildingBaseZ = new int[0];
    private static int[] buildingTopX = new int[0];
    private static int[] buildingTopZ = new int[0];
    private static int[] buildingShadowX = new int[0];
    private static int[] buildingShadowZ = new int[0];
    private static final int[] buildingWallX = new int[4];
    private static final int[] buildingWallZ = new int[4];
    /** 扫描线交点缓冲，避免每次 fillPolygon 分配 List<Integer> 并装箱。 */
    private static int[] intersectionScratch = new int[0];

    static {
        for (int index = 0; index < ROAD_BUCKET_ELEVATIONS * ROAD_BUCKET_PRIORITIES; index++) {
            roadBuckets.add(new ArrayList<>());
        }
    }

    /** 保证建筑复用缓冲至少能容纳 count 个顶点。 */
    private static void ensureBuildingBuffers(int count) {
        if (buildingBaseX.length >= count) return;
        buildingBaseX = new int[count];
        buildingBaseZ = new int[count];
        buildingTopX = new int[count];
        buildingTopZ = new int[count];
        buildingShadowX = new int[count];
        buildingShadowZ = new int[count];
    }

    public static void init() {
        HudRenderCallback.EVENT.register((ps, tickDelta) -> {
            try {
                Minecraft client = Minecraft.getInstance();
                if (client.player == null || client.options.hideGui) return;
                render(ps, client);
            } catch (Exception e) {
                PathTracing.LOGGER.error("[NavHud] 渲染异常", e);
            }
        });
    }

    private static void render(PoseStack ps, Minecraft client) {
        if (!visible) return;
        if (railwayPanelMode) {
            renderRailwayPanel(ps, client);
            return;
        }
        Player p = client.player;
        double px = p.getX(), py = p.getY(), pz = p.getZ();
        float yaw = p.getYRot();
        boolean navActive = NavRouteData.isActive();

        int panelX = 6, panelY = 6;

        // 面板背景 + 边框
        GuiComponent.fill(ps, panelX, panelY, panelX + PANEL_W, panelY + PANEL_H, BG_PANEL);
        GuiComponent.fill(ps, panelX, panelY, panelX + PANEL_W, panelY + 1, MAP_BORDER);
        GuiComponent.fill(ps, panelX, panelY + PANEL_H - 1, panelX + PANEL_W, panelY + PANEL_H, MAP_BORDER);
        GuiComponent.fill(ps, panelX, panelY, panelX + 1, panelY + PANEL_H, MAP_BORDER);
        GuiComponent.fill(ps, panelX + PANEL_W - 1, panelY, panelX + PANEL_W, panelY + PANEL_H, MAP_BORDER);

        int hx = panelX + PAD, hy = panelY + PAD;
        if (navActive) {
            NavRouteData.tick(px, py, pz);
            renderHeader(ps, client, hx, hy, px, py, pz);
        } else {
            renderHeaderIdle(ps, client, hx, hy);
        }

        int mapX = panelX + PAD, mapY = panelY + PAD + HEADER_H;
        renderMap(ps, client, mapX, mapY, px, pz, yaw, navActive);

        int fx = panelX + PAD, fy = mapY + MAP_H + 1;
        renderFooter(ps, client, fx, fy, px, pz, navActive);

        // 收费站提示画在面板下方的虚空背景处，不改动面板内的任何布局
        String tollMessage = TollBoothTracker.getMessage();
        if (!tollMessage.isEmpty()) {
            String shown = client.font.plainSubstrByWidth(tollMessage, PANEL_W + 90);
            client.font.drawShadow(ps, new TextComponent(shown),
                panelX, panelY + PANEL_H + 4, TollBoothTracker.getMessageColor());
        }

        // 连接/同步提示：info 黄（连接中）、ok 绿（已连上）、fail 红（失败）
        String syncNotice = SaveSync.currentNotice();
        if (!syncNotice.isEmpty()) {
            String shownSync = client.font.plainSubstrByWidth(syncNotice, PANEL_W + 90);
            int syncY = panelY + PANEL_H + 4 + (tollMessage.isEmpty() ? 0 : 12);
            String kind = SaveSync.currentNoticeKind();
            int color = 0xFFDC2626;
            if ("ok".equals(kind)) color = 0xFF3DDC84;
            else if ("info".equals(kind)) color = 0xFFFFD966;
            client.font.drawShadow(ps, new TextComponent(shownSync), panelX, syncY, color);
        }

        // 绑定码兜底（REQ-228）：浏览器拦截回环桥接时，玩家可手抄此 6 位码到页面
        String bindCodeText = DetachedMode.currentBindCode();
        if (!bindCodeText.isEmpty()) {
            int bindY = panelY + PANEL_H + 4 + (tollMessage.isEmpty() ? 0 : 12) + (syncNotice.isEmpty() ? 0 : 12);
            client.font.drawShadow(ps, new TextComponent("绑定码 " + bindCodeText), panelX, bindY, 0xFFFFD966);
        }
    }

    private static void renderRailwayPanel(PoseStack ps, Minecraft client) {
        int panelX = 6, panelY = 6;
        MtrNavigationData.View view = MtrNavigationData.getView();
        int stationGap = 26;
        int contentHeight = 61;
        int visibleLegCount = view.active ? Math.min(2, view.legs.size()) : 0;
        if (view.active) {
            for (int index = 0; index < visibleLegCount; index++) {
                MtrNavigationData.ViewLeg leg = view.legs.get(index);
                contentHeight += 54 + Math.max(0, leg.stations.size() - 1) * stationGap;
            }
            contentHeight += Math.max(0, visibleLegCount - 1) * 8;
        }
        contentHeight = view.active ? Math.max(104, contentHeight) : 104;
        float availablePanelHeight = Math.max(1F,
            client.getWindow().getGuiScaledHeight() * 0.75F - 12F);
        float layoutScale = Math.min(0.82F, availablePanelHeight / contentHeight);
        panelX = Math.round(panelX / layoutScale);
        panelY = Math.round(panelY / layoutScale);
        int logicalScreenWidth = (int) (client.getWindow().getGuiScaledWidth() / layoutScale);
        // 大 GUI 缩放下 logicalScreenWidth - panelX * 2 可能为 0 甚至负数，
        // 会让面板退化成空条纹、并让文字可用宽度变成负数；此处保证至少 1 像素。
        int panelW = Math.max(1, Math.min(240, logicalScreenWidth - panelX * 2));
        int panelH = contentHeight;
        ps.pushPose();
        ps.scale(layoutScale, layoutScale, 1);
        int border = 0xFFCBD2DA;
        GuiComponent.fill(ps, panelX, panelY, panelX + panelW, panelY + panelH, 0xFFFDFDFD);
        GuiComponent.fill(ps, panelX, panelY, panelX + panelW, panelY + 2, border);
        GuiComponent.fill(ps, panelX, panelY + panelH - 2, panelX + panelW, panelY + panelH, border);
        GuiComponent.fill(ps, panelX, panelY, panelX + 2, panelY + panelH, border);
        GuiComponent.fill(ps, panelX + panelW - 2, panelY, panelX + panelW, panelY + panelH, border);

        client.font.draw(ps, new TextComponent("铁路导航"), panelX + 9, panelY + 8, 0xFF111827);
        client.font.draw(ps, new TextComponent("` 切换地图"),
            panelX + panelW - 64, panelY + 8, 0xFF64748B);

        if (!view.active || view.legs.isEmpty()) {
            String idle = "无目标";
            client.font.draw(ps, new TextComponent(idle), panelX + panelW / 2F - client.font.width(idle) / 2F,
                panelY + panelH / 2F, 0xFF111111);
            ps.popPose();
            return;
        }

        fillRoundedRect(ps, panelX + 8, panelY + 23, panelW - 16, 29, 5, 0xFF2563EB);
        String firstInstructionLine = client.font.plainSubstrByWidth(view.instruction, panelW - 30);
        String secondInstructionLine = view.instruction.substring(firstInstructionLine.length());
        client.font.draw(ps, new TextComponent(firstInstructionLine), panelX + 15, panelY + 28, 0xFFFFFFFF);
        if (!secondInstructionLine.isEmpty()) {
            client.font.draw(ps, new TextComponent(client.font.plainSubstrByWidth(secondInstructionLine, panelW - 30)),
                panelX + 15, panelY + 39, 0xFFFFFFFF);
        }

        int y = panelY + 58;
        for (int legIndex = 0; legIndex < visibleLegCount; legIndex++) {
            MtrNavigationData.ViewLeg leg = view.legs.get(legIndex);
            int routeColor = parseColor(leg.color, 0xFF0EA5A0);
            int stationStartY = y + 26;
            int stationEndY = stationStartY + Math.max(0, leg.stations.size() - 1) * stationGap;
            int legBottom = stationEndY + 23;
            GuiComponent.fill(ps, panelX + 6, y - 2, panelX + 9, legBottom, routeColor);

            String routeName = client.font.plainSubstrByWidth(leg.routeName, panelW - 28);
            client.font.draw(ps, new TextComponent("乘坐 " + routeName), panelX + 13, y, 0xFF172033);
            client.font.draw(ps, new TextComponent(client.font.plainSubstrByWidth(leg.boardingPlatform, panelW - 28)),
                panelX + 13, y + 11, 0xFF087B78);

            int lineX = panelX + 67;
            for (int stationIndex = 0; stationIndex < leg.stations.size(); stationIndex++) {
                int stationY = stationStartY + stationIndex * stationGap;
                int passedBoundary = leg.markerBetweenAfter >= 0 ? leg.markerBetweenAfter + 1
                    : leg.markerStationIndex >= 0 ? leg.markerStationIndex : leg.passedThroughIndex;
                boolean passed = leg.current && stationIndex < passedBoundary;
                int stationColor = passed ? 0xFFB5BDC8 : routeColor;
                if (stationIndex + 1 < leg.stations.size()) {
                    boolean passedSegment = leg.current && stationIndex < passedBoundary;
                    GuiComponent.fill(ps, lineX - 1, stationY + 4, lineX + 1, stationY + stationGap + 4,
                        passedSegment ? 0xFFCBD1D9 : routeColor);
                }
                fillSmoothCircle(ps, lineX, stationY + 4, 4.5F, stationColor);
                fillSmoothCircle(ps, lineX, stationY + 4, 2.5F, 0xFFFFFFFF);
                String stationName = client.font.plainSubstrByWidth(leg.stations.get(stationIndex), panelW - 84);
                client.font.draw(ps, new TextComponent(stationName), lineX + 7, stationY, passed ? 0xFF9AA3AE : 0xFF111827);
                if (leg.current && leg.markerStationIndex == stationIndex) {
                    drawPositionArrow(ps, lineX - 14, stationY + 4);
                    client.font.draw(ps, new TextComponent("您的位置"), lineX + 7, stationY + 10, 0xFF087B78);
                }
                if (leg.current && leg.markerBetweenAfter == stationIndex) {
                    int markerY = stationY + (int) Math.round(stationGap * leg.markerBetweenProgress) + 4;
                    drawPositionArrow(ps, lineX - 14, markerY);
                    client.font.draw(ps, new TextComponent("您的位置"), lineX + 7, markerY - 4, 0xFF087B78);
                }
            }
            client.font.draw(ps, new TextComponent(client.font.plainSubstrByWidth(leg.arrivalStatus, panelW - 28)),
                panelX + 13, stationEndY + 14, 0xFF334155);
            y = legBottom + 5;

            if (legIndex + 1 < visibleLegCount) {
                GuiComponent.fill(ps, panelX + 13, y, panelX + panelW - 13, y + 1, 0xFFE2E6EA);
                y += 8;
            }
        }
        ps.popPose();
    }

    private static void fillRoundedRect(PoseStack ps, int x, int y, int width, int height, int radius, int color) {
        GuiComponent.fill(ps, x + radius, y, x + width - radius, y + height, color);
        GuiComponent.fill(ps, x, y + radius, x + width, y + height - radius, color);
        fillCircle(ps, x + radius, y + radius, radius, color);
        fillCircle(ps, x + width - radius - 1, y + radius, radius, color);
        fillCircle(ps, x + radius, y + height - radius - 1, radius, color);
        fillCircle(ps, x + width - radius - 1, y + height - radius - 1, radius, color);
    }

    private static void fillSmoothCircle(PoseStack ps, int cx, int cy, float radius, int color) {
        int bound = (int) Math.ceil(radius);
        int baseAlpha = color >>> 24;
        for (int y = -bound; y <= bound; y++) {
            double widthSquared = (radius + 0.5F) * (radius + 0.5F) - y * y;
            if (widthSquared <= 0) continue;
            double halfWidth = Math.sqrt(widthSquared) - 0.5;
            int solidHalfWidth = (int) Math.floor(halfWidth);
            GuiComponent.fill(ps, cx - solidHalfWidth, cy + y,
                cx + solidHalfWidth + 1, cy + y + 1, color);
            float edgeCoverage = (float) (halfWidth - solidHalfWidth);
            if (edgeCoverage > 0.01F) {
                int edgeAlpha = Math.round(baseAlpha * edgeCoverage);
                int edgeColor = (edgeAlpha << 24) | (color & 0x00FFFFFF);
                GuiComponent.fill(ps, cx - solidHalfWidth - 1, cy + y,
                    cx - solidHalfWidth, cy + y + 1, edgeColor);
                GuiComponent.fill(ps, cx + solidHalfWidth + 1, cy + y,
                    cx + solidHalfWidth + 2, cy + y + 1, edgeColor);
            }
        }
    }

    private static void drawPositionArrow(PoseStack ps, int x, int y) {
        int color = 0xFF16A34A;
        for (int row = -5; row <= 5; row++) {
            int width = 6 - Math.abs(row);
            GuiComponent.fill(ps, x, y + row, x + Math.max(1, width), y + row + 1, color);
        }
    }

    private static int parseColor(String value, int fallback) {
        try {
            String normalized = value == null ? "" : value.trim().replace("#", "");
            if (normalized.length() == 6) return 0xFF000000 | Integer.parseInt(normalized, 16);
        } catch (Exception ignored) {}
        return fallback;
    }

    // ==================== 头部 ====================

    /** 匝道/出口预告的距离（格）。 */
    private static final int ROAD_CHANGE_AHEAD_BLOCKS = 50;
    /** 隧道进出只在 20 格内播报：在道路上过早提示"进隧道"没有意义。 */
    private static final int TUNNEL_AHEAD_BLOCKS = 20;
    /** 最近一次 roadChangeAheadText() 算出的距离（格）；仅由渲染线程读写。 */
    private static int roadChangeAheadBlocks = 0;

    /** 该坐标所在收费区的名称（用于"某某收费站"），没有则返回空串。 */
    private static String tollStationNear(double x, double z) {
        for (RoadDataLoader.TollZone zone : RoadDataLoader.loadTollZones()) {
            if (!zone.contains(x, z)) continue;
            String name = zone.name == null ? "" : zone.name.trim();
            if (name.isEmpty()) continue;
            return name.endsWith("站") ? name : name + "收费站";
        }
        return "";
    }

    /**
     * 沿当前导航路线向前找最近一次"驶入/驶出高速或快速路"，生成预告文字。
     * 与转弯提示同一风格（"N 格后…"）与同一颜色，超过 ROAD_CHANGE_AHEAD_BLOCKS 格时返回空串。
     */
    private static String roadChangeAheadText(double px, double pz) {
        if (!NavRouteData.isActive()) return "";
        List<NavRouteData.RoutePoint> pts = NavRouteData.getPoints();
        if (pts == null || pts.size() < 2) return "";
        List<RoadDataLoader.RoadSegment> roads = RoadDataLoader.loadRoadSegments();
        if (roads.isEmpty()) return "";

        int count = pts.size();
        int passed = Math.max(0, Math.min(NavRouteData.getPassedIndex(), count - 1));
        double[] prefix = routePrefixDistances(pts, NavRouteData.getRevision());

        // 逐点判断该处是否已经属于高速/快速路。这部分只与"路线+道路数据"有关，
        // 与玩家位置无关，因此按 (路线版本, 道路版本) 缓存，避免每帧分配数组（GC 压力）。
        boolean[] onFast = ensureRouteFastCache(pts);
        String[] fastName = routeFastNames;

        // 玩家在当前路段上已经走过的距离：减去它，格数才会随前进平滑减少，
        // 否则只在跨过路线点时跳变，看起来像"格数固定"。
        double travelled = Math.hypot(px - pts.get(passed).x, pz - pts.get(passed).z);
        for (int i = passed + 1; i < count; i++) {
            if (onFast[i] == onFast[i - 1]) continue;
            double blocks = prefix[i] - prefix[passed] - travelled;
            if (blocks < 0) blocks = 0;
            if (blocks > ROAD_CHANGE_AHEAD_BLOCKS) return "";   // 还不在提示范围内
            String name = fastName[i] == null || fastName[i].isEmpty()
                ? (onFast[i] ? "高速" : "快速路") : fastName[i];
            // 只返回动作与路名（短的），距离由 roadChangeAheadBlocks 带出，
            // 便于与"直行N格"合并显示在同一行。
            roadChangeAheadBlocks = (int) Math.round(blocks);
            return (onFast[i] ? "进入 " : "驶出 ") + name;
        }
        roadChangeAheadBlocks = 0;
        return "";
    }

    /** 路线"是否高速/快速路"的缓存；键为 (路线版本, 道路版本)，两者任一变化才重建。 */
    private static long routeFastCacheRouteRevision = -1;
    private static long routeFastCacheRoadRevision = -1;
    private static int routeFastCacheSize = -1;
    private static boolean[] routeFastFlags = new boolean[0];
    private static String[] routeFastNames = new String[0];
    /** 每个路线点是否处于地下（=隧道）、是否处于高架、是否为跨层段（=匝道）、以及道路等级序号。 */
    private static boolean[] routeUnderground = new boolean[0];
    private static boolean[] routeElevated = new boolean[0];
    private static boolean[] routeCrossLayer = new boolean[0];
    private static int[] routeLevelRank = new int[0];
    /** 每个路线点所属连接的模式（"RAMP"=匝道模式）；普通道路为空串。 */
    private static String[] routeTransitionMode = new String[0];

    /** 该路线点所属连接是否为"匝道模式"（编辑器可切换，默认通用模式）。 */
    private static boolean isRampMode(int index) {
        if (index < 0 || index >= routeTransitionMode.length) return false;
        String mode = routeTransitionMode[index];
        return mode != null && mode.toUpperCase().contains("RAMP");
    }

    private static boolean[] ensureRouteFastCache(List<NavRouteData.RoutePoint> pts) {
        long routeRevision = NavRouteData.getRevision();
        long roadRevision = RoadDataLoader.getRevision();
        int count = pts.size();
        if (routeFastCacheRouteRevision == routeRevision
                && routeFastCacheRoadRevision == roadRevision
                && routeFastCacheSize == count) {
            return routeFastFlags;
        }
        boolean[] flags = new boolean[count];
        String[] names = new String[count];
        boolean[] underground = new boolean[count];
        boolean[] elevated = new boolean[count];
        boolean[] crossLayer = new boolean[count];
        int[] levelRank = new int[count];
        String[] transitionMode = new String[count];
        List<RoadDataLoader.RoadSegment> roads = RoadDataLoader.loadRoadSegments();
        for (int i = 0; i < count && !roads.isEmpty(); i++) {
            int seg = Math.min(i, count - 2);
            NavRouteData.RoutePoint a = pts.get(seg), b = pts.get(seg + 1);
            RoadDataLoader.RoadSegment road =
                findMatchingRoadSegmentFor(seg, a.x, a.z, b.x, b.z, roads);
            if (road == null) continue;
            flags[i] = road.level == RoadDataLoader.RoadLevel.HIGHWAY
                || road.level == RoadDataLoader.RoadLevel.EXPRESSWAY;
            String raw = road.roadName == null ? "" : road.roadName.trim();
            // 道路名是"显示名|正式名"的双段格式（如 "S204|G5"）。只取第一段会让人误以为
            // 全程都在同一条路上；两段不同时把两段都显示出来。
            String[] parts = raw.split("\\|");
            names[i] = parts.length >= 2 && !parts[0].trim().equals(parts[1].trim())
                ? parts[0].trim() + "/" + parts[1].trim()
                : parts[0].trim();
            underground[i] = "UNDERGROUND".equals(road.roadType) || "TUNNEL".equals(road.roadType);
            elevated[i] = "ELEVATED".equals(road.roadType);
            crossLayer[i] = road.crossLayer;
            levelRank[i] = levelRankOf(road.level);
            transitionMode[i] = road.transitionMode == null ? "" : road.transitionMode;
        }
        // 跨层连接（编辑器里的紫色连接）不属于任何一条道路，匹配不到道路名。
        // 用相邻路线点的名字回填，保证此类点位的提示里也始终有道路名。
        for (int i = 0; i < count; i++) {
            if (names[i] != null && !names[i].isEmpty()) continue;
            for (int step = 1; step < count; step++) {
                int prev = i - step, next = i + step;
                if (prev >= 0 && names[prev] != null && !names[prev].isEmpty()) {
                    names[i] = names[prev];
                    break;
                }
                if (next < count && names[next] != null && !names[next].isEmpty()) {
                    names[i] = names[next];
                    break;
                }
            }
        }
        routeFastFlags = flags;
        routeFastNames = names;
        routeUnderground = underground;
        routeElevated = elevated;
        routeCrossLayer = crossLayer;
        routeLevelRank = levelRank;
        routeTransitionMode = transitionMode;
        routeFastCacheRouteRevision = routeRevision;
        routeFastCacheRoadRevision = roadRevision;
        routeFastCacheSize = count;
        return routeFastFlags;
    }

    /** 道路等级序号：高速4 / 快速3 / 干线2 / 一般1 / 小巷0。 */
    private static int levelRankOf(RoadDataLoader.RoadLevel level) {
        if (level == null) return 1;
        switch (level) {
            case HIGHWAY: return 4;
            case EXPRESSWAY: return 3;
            case STRATEGIC_ROUTE: return 2;
            case LANE: return 0;
            default: return 1;
        }
    }

    /** 最近一次 specialAheadText() 算出的距离（格）。 */
    private static int specialAheadBlocks = 0;

    /**
     * 匝道 / 隧道 / 驶离快速路的转向提示：在离开高速、快速路或主要干线时，
     * 或即将进入地下（隧道）时，给出方向性指引。距离同样由 specialAheadBlocks 带出，
     * 便于与"N格后…"合并显示在左上角的主信息行。
     */
    private static String specialAheadText(double px, double pz) {
        specialAheadBlocks = 0;
        if (!NavRouteData.isActive()) return "";
        List<NavRouteData.RoutePoint> pts = NavRouteData.getPoints();
        if (pts == null || pts.size() < 3) return "";
        boolean[] onFast = ensureRouteFastCache(pts);
        int count = pts.size();
        int passed = Math.max(0, Math.min(NavRouteData.getPassedIndex(), count - 1));
        double[] prefix = routePrefixDistances(pts, NavRouteData.getRevision());
        double travelled = Math.hypot(px - pts.get(passed).x, pz - pts.get(passed).z);

        for (int i = passed + 1; i < count; i++) {
            double blocks = prefix[i] - prefix[passed] - travelled;
            if (blocks < 0) blocks = 0;
            if (blocks > ROAD_CHANGE_AHEAD_BLOCKS) return "";   // 还不在提示范围内
            String roadName = routeFastNames[i] == null || routeFastNames[i].isEmpty()
                ? "前方" : routeFastNames[i];

            // 1) 图层变化。编辑器共三层：高架 / 中间 / 地下。
            //    隧道（进出地下）只在 20 格内提示；超过就交给后文去判断更近的匝道/出口。
            if (routeUnderground[i] != routeUnderground[i - 1]) {
                if (blocks > TUNNEL_AHEAD_BLOCKS) continue;
                specialAheadBlocks = (int) Math.round(blocks);
                // 隧道名用"当前道路名 + 隧道"，而不是等路名本身以"隧道"结尾
                // 名字取"隧道那一段"的道路名：进入时用隧道内的点(i)，退出时用仍在地下的一点(i-1)。
                // 否则会把恰好与隧道口几何重合的另一条路（例如东治路）当成隧道名。
                int nameIdx = routeUnderground[i] ? i : Math.max(0, i - 1);
                String base = routeFastNames[nameIdx] == null || routeFastNames[nameIdx].isEmpty()
                    ? "前方道路" : routeFastNames[nameIdx];
                String tunnel = base.endsWith("隧道") ? base : base + "隧道";
                return routeUnderground[i] ? "进入 " + tunnel : "退出 " + tunnel;
            }
            if (routeElevated[i] != routeElevated[i - 1]) {
                specialAheadBlocks = (int) Math.round(blocks);
                if (routeElevated[i]) return "向 " + roadName + " 方向上高架";
                return "向 " + roadName + " 方向下高架";
            }
            // 2) 跨层段：只有"匝道模式"的连接才说"出匝道"，其余一律"往 XX 方向走"
            if (routeCrossLayer[i] && !routeCrossLayer[i - 1]) {
                specialAheadBlocks = (int) Math.round(blocks);
                return isRampMode(i) ? "向 " + roadName + " 方向出匝道" : "往 " + roadName + " 方向走";
            }
            // 3) 离开高速/快速路/主要干线：同样是匝道模式才叫出匝道
            boolean leavingFast = routeLevelRank[i - 1] >= 2 && routeLevelRank[i] < 2;
            if (leavingFast) {
                specialAheadBlocks = (int) Math.round(blocks);
                return isRampMode(i) ? "向 " + roadName + " 方向出匝道" : "往 " + roadName + " 方向走";
            }
        }
        return "";
    }

    /** 常态行驶时道路的整体偏向：0=直行，-1=稍向左，+1=稍向右（同时决定箭头角度）。 */
    private static int alongBearingDeg = 0;

    /**
     * 常态行驶提示，模仿现实导航 App：
     *   普通道路上 → "沿 XX 行驶 N 格"，道路并非直线时补"（稍向左/稍向右）"
     *   隧道内     → "在 XX隧道 行驶 N 格"
     * 拿不到道路名时退回原来的"直行N格"。
     */
    private static String drivingAlongText(int blocksToTurn, double px, double py, double pz) {
        List<NavRouteData.RoutePoint> pts = NavRouteData.getPoints();
        if (pts == null || pts.isEmpty()) return "直行" + blocksToTurn + "格";
        ensureRouteFastCache(pts);
        final int count = pts.size();
        int passed = Math.max(0, Math.min(NavRouteData.getPassedIndex(), count - 1));
        // 路名按玩家水平位置查询；隧道状态用"路线自身的图层/高度"判断
        // （存档节点没有 y，玩家真实 y 与图层默认高度差上百格，不能用来判定图层）。
        String road = roadNameAtPlayer(px, py, pz);
        boolean inTunnel = passed < routeUnderground.length && routeUnderground[passed];
        if (road.isEmpty()) {
            // 玩家位置刚好落在道路外侧时的兜底：用路线点缓存里最近的有名点。
            for (int i = passed; i < count && road.isEmpty(); i++) {
                if (routeFastNames[i] != null) road = routeFastNames[i];
            }
            for (int i = passed - 1; i >= 0 && road.isEmpty(); i--) {
                if (routeFastNames[i] != null) road = routeFastNames[i];
            }
        }

        // 道路偏向：按"沿路线的实际距离"取窗口（不是点数）。
        // 原来按点数取窗口，路线点稀疏时窗口跨度过大 → 笔直的道路被算成"稍向"，
        // 而真正缓偏的道路又被平均成直行。改为固定米数窗口后两者都正确。
        alongBearingDeg = 0;
        String curve = "";
        double[] prefix = routePrefixDistances(pts, NavRouteData.getRevision());
        // 距离用"玩家实际走过的位移"修正，数字才会连续跳动（否则每跨一个路线点才跳一次，约 100 米一档）
        double travelled = Math.hypot(px - pts.get(passed).x, pz - pts.get(passed).z);
        double dHere = prefix[passed] + travelled;
        // 窗口收窄到 ±20 米：原来向前取 50 米，会把前方 50 米外的弯提前报成"稍向"（S204 前段误报）
        pointAtRouteDistance(pts, prefix, dHere - 20.0, routeSampleA);
        pointAtRouteDistance(pts, prefix, dHere, routeSampleB);
        pointAtRouteDistance(pts, prefix, dHere + 20.0, routeSampleC);
        double v1x = routeSampleB[0] - routeSampleA[0], v1z = routeSampleB[1] - routeSampleA[1];
        double v2x = routeSampleC[0] - routeSampleB[0], v2z = routeSampleC[1] - routeSampleB[1];
        double len1 = Math.hypot(v1x, v1z), len2 = Math.hypot(v2x, v2z);
        if (len1 > 3 && len2 > 3) {
            double sin = (v1x * v2z - v1z * v2x) / (len1 * len2);
            // MC 坐标 x=东、z=南，屏幕 y 向下：向左偏转时该叉积为**负**
            if (Math.abs(sin) > 0.20) {                    // 约 11.5° 以上才算有偏向
                if (sin < 0) { alongBearingDeg = -45; curve = "（稍向左）"; }
                else { alongBearingDeg = 45; curve = "（稍向右）"; }
            }
        }

        if (road.isEmpty()) return "直行" + blocksToTurn + "格";
        // 距离取"沿当前道路到下一个变化点"（路名改变处），而不是全程剩余。
        // 网页推送的路线不含转弯指令时，blocksToTurn 会退化成全程距离（例如 2.8km），
        // 看起来就像"一路都在同一条路上走完全程"。这才是现实导航的语义：
        // "沿 S204 行驶 906 格"，到 G5 再变成"沿 G5东沿高速 行驶 …"。
        int alongBlocks = blocksToTurn;
        // prefix（沿路线累计距离）已在上方的曲线检测处取得，这里直接复用
        for (int i = passed + 1; i < count; i++) {
            String next = routeFastNames[i] == null ? "" : routeFastNames[i];
            if (!next.equals(road)) {
                int until = (int) Math.round(prefix[i] - dHere);
                if (until > 0 && until < alongBlocks) alongBlocks = until;
                break;
            }
        }
        String where = inTunnel
            ? "在 " + (road.endsWith("隧道") ? road : road + "隧道")
            : "沿 " + road;
        return where + " 行驶 " + alongBlocks + "格" + curve;
    }

    /** 最近一次 specialAheadText() 命中的路线点下标（用于推导箭头角度），-1 表示无。 */
    private static int specialAheadIndex = -1;

    /**
     * 导航箭头图标：0° 指向正上方（常态 / 隧道 / 直行），
     * 正角度为顺时针（右转、右侧匝道），负角度为逆时针。
     * 尺寸由调用方给出，约为限速徽标的 1.3 倍。
     */
    private static void drawArrowIcon(PoseStack ps, int cx, int cy, int size, int degrees, int color) {
        int half = Math.max(4, size / 2);
        int shaftW = Math.max(2, half / 3);
        ps.pushPose();
        ps.translate(cx, cy, 0);
        ps.mulPose(Vector3f.ZP.rotationDegrees(degrees));
        // 向上三角头：逐行加宽
        for (int r = 0; r < half; r++) {
            int w = r + 1;
            GuiComponent.fill(ps, -w, -half + r, w, -half + r + 1, color);
        }
        // 杆
        GuiComponent.fill(ps, -shaftW, 0, shaftW, half, color);
        ps.popPose();
    }

    /** 由过渡点前后的路线方向求箭头角度：直行=0，右转为正、左转为负。 */
    private static int transitionAngleDeg() {
        List<NavRouteData.RoutePoint> pts = NavRouteData.getPoints();
        if (pts == null || specialAheadIndex < 1 || specialAheadIndex + 1 >= pts.size()) return 0;
        NavRouteData.RoutePoint a = pts.get(specialAheadIndex - 1);
        NavRouteData.RoutePoint b = pts.get(specialAheadIndex);
        NavRouteData.RoutePoint c = pts.get(specialAheadIndex + 1);
        double v1x = b.x - a.x, v1z = b.z - a.z;
        double v2x = c.x - b.x, v2z = c.z - b.z;
        double cross = v1x * v2z - v1z * v2x;          // >0 表示左转（MC 坐标 x-z 平面）
        double dot = v1x * v2x + v1z * v2z;
        if (Math.abs(cross) < 1e-6 && dot > 0) return 0;
        return cross < 0 ? -45 : 45;                   // 叉积为负 = 左（MC x=东 z=南）
    }

    /** 最近一次 geometryTurnAhead() 的结果。 */
    private static int geoTurnBlocks = 0;
    private static int geoTurnDeg = 0;
    private static String geoTurnLabel = "";

    /**
     * 由路线**自身的几何形状**判断前方转弯，不依赖路口 / 连接点。
     * 因此"整条路内部拐 90 度弯"（没有十字/丁字路口）同样能识别。
     * 角度分级：<22° 不算；22~55° = 靠左/靠右（箭头 ±45°）；>=55° = 左转/右转（箭头 ±90°）。
     */
    private static boolean geometryTurnAhead(double px, double pz) {
        geoTurnBlocks = 0;
        geoTurnDeg = 0;
        geoTurnLabel = "";
        List<NavRouteData.RoutePoint> pts = NavRouteData.getPoints();
        if (pts == null || pts.size() < 4) return false;
        ensureRouteFastCache(pts);
        int count = pts.size();
        int passed = Math.max(0, Math.min(NavRouteData.getPassedIndex(), count - 1));
        double[] prefix = routePrefixDistances(pts, NavRouteData.getRevision());
        double travelled = Math.hypot(px - pts.get(passed).x, pz - pts.get(passed).z);

        int base = Math.min(passed + 2, count - 2);
        double bx = pts.get(base).x - pts.get(passed).x;
        double bz = pts.get(base).z - pts.get(passed).z;
        double baseLen = Math.hypot(bx, bz);
        if (baseLen < 1.0) return false;

        for (int i = base + 1; i < count - 1; i++) {
            double blocks = prefix[i] - prefix[passed] - travelled;
            if (blocks > 30) return false;                       // 只看 30 格内
            double vx = pts.get(i + 1).x - pts.get(i).x;
            double vz = pts.get(i + 1).z - pts.get(i).z;
            double vLen = Math.hypot(vx, vz);
            if (vLen < 1.0) continue;
            double sin = (bx * vz - bz * vx) / (baseLen * vLen);
            double cos = (bx * vx + bz * vz) / (baseLen * vLen);
            double angle = Math.toDegrees(Math.atan2(sin, cos));
            if (Math.abs(angle) < 22.0) continue;                // 还不够弯，继续往前找
            boolean left = angle < 0;                        // 叉积为负 = 左（MC x=东 z=南）
            geoTurnBlocks = (int) Math.round(Math.max(0, blocks));
            if (Math.abs(angle) >= 55.0) {
                geoTurnDeg = left ? -90 : 90;
                geoTurnLabel = left ? "左转" : "右转";
            } else {
                geoTurnDeg = left ? -45 : 45;
                geoTurnLabel = left ? "靠左" : "靠右";
            }
            return true;
        }
        return false;
    }

    /** 取路线上"累计距离 = target"处的坐标，写入 out（复用数组，避免每帧分配）。 */
    private static void pointAtRouteDistance(List<NavRouteData.RoutePoint> pts, double[] prefix,
                                             double target, double[] out) {
        int last = pts.size() - 1;
        if (last < 0) { out[0] = 0; out[1] = 0; return; }
        if (target <= prefix[0]) { out[0] = pts.get(0).x; out[1] = pts.get(0).z; return; }
        if (target >= prefix[last]) { out[0] = pts.get(last).x; out[1] = pts.get(last).z; return; }
        int lo = 0, hi = last;
        while (lo + 1 < hi) {
            int m = (lo + hi) >> 1;
            if (prefix[m] <= target) lo = m; else hi = m;
        }
        double span = prefix[hi] - prefix[lo];
        double t = span < 1e-6 ? 0.0 : (target - prefix[lo]) / span;
        out[0] = pts.get(lo).x + (pts.get(hi).x - pts.get(lo).x) * t;
        out[1] = pts.get(lo).z + (pts.get(hi).z - pts.get(lo).z) * t;
    }

    /** 三个复用的采样点缓冲（供 pointAtRouteDistance 写入，零分配）。 */
    private static final double[] routeSampleA = new double[2];
    private static final double[] routeSampleB = new double[2];
    private static final double[] routeSampleC = new double[2];
    /**
     * 玩家所在的道路段：水平距离为主，高度差只作**权重**而不做硬门槛。
     * 注意存档节点通常没有 y，加载器填的是图层默认高度（GROUND=64），
     * 而实际世界地面可能在 y≈-60，因此绝不能拿玩家真实 y 去硬过滤。
     */
    private static RoadDataLoader.RoadSegment roadSegmentAtPlayer(double px, double py, double pz) {
        List<RoadDataLoader.RoadSegment> roads = RoadDataLoader.loadRoadSegments();
        RoadDataLoader.RoadSegment best = null;
        double bestScore = Double.MAX_VALUE;
        for (RoadDataLoader.RoadSegment seg : roads) {
            double dx = seg.endX - seg.startX, dz = seg.endZ - seg.startZ;
            double lenSq = dx * dx + dz * dz;
            double t = lenSq < 1e-9 ? 0.0 : Math.max(0.0, Math.min(1.0,
                ((px - seg.startX) * dx + (pz - seg.startZ) * dz) / lenSq));
            double qx = seg.startX + dx * t, qz = seg.startZ + dz * t;
            double horiz = Math.hypot(px - qx, pz - qz);
            if (horiz > 20.0) continue;
            double segY = seg.startY + (seg.endY - seg.startY) * t;
            double vert = Math.abs(py - segY);
            // 高度权重必须足够大：同一条走廊上地面段与隧道段的水平距离几乎相同，
            // 权重太小（曾用 0.02）会让"先遍历到的地面段"胜出，于是隧道内仍显示"沿 XX 高速"。
            // 玩家真实 y 与图层默认 y 之间有固定偏移，但比较**段与段**时偏移会抵消，所以加大权重是安全的。
            double score = horiz + Math.min(vert, 200.0) * 0.5;
            if (score < bestScore) { bestScore = score; best = seg; }
        }
        return best;
    }

    /** 玩家所在道路的显示名（取"显示名|正式名"的第一段；两段不同则都显示）。 */
    private static String roadNameAtPlayer(double px, double py, double pz) {
        RoadDataLoader.RoadSegment seg = roadSegmentAtPlayer(px, py, pz);
        if (seg == null || seg.roadName == null) return "";
        String[] parts = seg.roadName.trim().split("\\|");
        if (parts.length >= 2 && !parts[0].trim().equals(parts[1].trim())) {
            return parts[0].trim() + "/" + parts[1].trim();
        }
        return parts[0].trim();
    }

    /** 画一行文字；若超出可用宽度则整体缩小字号，避免超出面板（穿模）。返回实际占用宽度。 */
    private static int drawFittedText(PoseStack ps, Minecraft client, String text,
                                      int x, int y, int color, int maxWidth) {
        if (text == null || text.isEmpty()) return 0;
        int width = client.font.width(text);
        if (width <= maxWidth) {
            client.font.drawShadow(ps, new TextComponent(text), x, y, color);
            return width;
        }
        float scale = Math.max(0.55f, (float) maxWidth / Math.max(1, width));
        ps.pushPose();
        ps.translate(x, y, 0);
        ps.scale(scale, scale, 1f);
        client.font.drawShadow(ps, new TextComponent(text), 0, 0, color);
        ps.popPose();
        return Math.round(width * scale);
    }

    /** 小一号的适配文字（第二层：导航目的地），超宽同样整体缩小。 */
    private static void drawSmallFittedText(PoseStack ps, Minecraft client, String text,
                                            int x, int y, int color, int maxWidth) {
        if (text == null || text.isEmpty()) return;
        float baseScale = 0.72f;
        int natural = Math.max(1, client.font.width(text));
        float scale = Math.round(natural * baseScale) <= maxWidth
            ? baseScale : Math.max(0.5f, (float) maxWidth / natural);
        ps.pushPose();
        ps.translate(x, y, 0);
        ps.scale(scale, scale, 1f);
        client.font.drawShadow(ps, new TextComponent(text), 0, 0, color);
        ps.popPose();
    }

    /** HUD 诊断日志限频（仅用于排查"路名/距离不随行驶变化"这类问题）。 */
    private static long lastHudDiagAt = 0L;

    /**
     * 隧道状态变化播报：-1 未知 / 0 地面 / 1 隧道。
     * 不再依赖"向前扫描到某个路线点"——路线点可能几百米一个，进入隧道那一步会直接跨过去，
     * 加上高速行驶一帧跨多点，都会让"进入隧道"永远播不出来。改为监听状态翻转，必然不漏。
     */
    private static int lastTunnelState = -1;
    private static String tunnelNotice = "";
    private static long tunnelNoticeUntil = 0L;

    private static void renderHeader(PoseStack ps, Minecraft client,
                                      int hx, int hy, double px, double py, double pz) {
        lastPlayerY = py;    // 供道路匹配判断层高（同走廊地面/地下段靠它区分）
        int blocksToTurn = NavRouteData.getBlocksToNextTurn(px, pz);
        NavRouteData.TurnDirection nextDir = NavRouteData.getNextTurnDirection();
        // 数据结合：前方若要在 50 格内进出高速/快速路，把距离并进"直行N格"这一行
        String aheadAction = NavRouteData.isActive() ? roadChangeAheadText(px, pz) : "";
        int aheadBlocks = roadChangeAheadBlocks;
        boolean hasAhead = !aheadAction.isEmpty() && aheadBlocks > 0;
        String dirText;
        int dirColor;

        // 匝道 / 隧道 / 出口指引优先级最高：这是最需要提前知道的信息
        String special = NavRouteData.isActive() ? specialAheadText(px, pz) : "";
        int specialBlocks = specialAheadBlocks;
        // 几何转弯：只看路线自身弯曲，不依赖路口，因此道路内部 90 度弯也能识别
        boolean geo = NavRouteData.isActive() && geometryTurnAhead(px, pz);
        // 隧道状态翻转播报（最高优先级，持续 5 秒）：
        // 进入/退出隧道的瞬间一定播报，不受路线点稀疏与车速影响。
        int hdrPassed0 = Math.max(0, Math.min(NavRouteData.getPassedIndex(), routeUnderground.length - 1));
        boolean inTunnelNow = routeUnderground.length > 0 && routeUnderground[hdrPassed0];
        int tunnelState = inTunnelNow ? 1 : 0;
        long nowDiag = System.currentTimeMillis();
        if (lastTunnelState < 0) {
            lastTunnelState = tunnelState;
        } else if (tunnelState != lastTunnelState) {
            lastTunnelState = tunnelState;
            // 名字优先取"隧道那一段"的路线点名称：退出时应取仍在地下的那个点，
            // 否则会用到恰好与隧道口重合的道路名（日志里出现过"退出 东治路隧道"）。
            int nameIdx = inTunnelNow ? hdrPassed0 : Math.max(0, hdrPassed0 - 1);
            String roadForTunnel = (nameIdx >= 0 && nameIdx < routeFastNames.length
                && routeFastNames[nameIdx] != null && !routeFastNames[nameIdx].isEmpty())
                ? routeFastNames[nameIdx] : roadNameAtPlayer(px, py, pz);
            if (roadForTunnel.isEmpty()) roadForTunnel = "前方道路";
            String tunnelName = roadForTunnel.endsWith("隧道") ? roadForTunnel : roadForTunnel + "隧道";
            tunnelNotice = (inTunnelNow ? "进入 " : "退出 ") + tunnelName;
            tunnelNoticeUntil = nowDiag + 800L;      // 只显示约 0.8 秒（原来 5 秒太长）
        }

        // 隧道内转弯优先于进出提示（避免隧道里一直显示直行）
        int hdrPassed = hdrPassed0;
        boolean headerInTunnel = routeUnderground.length > 0 && routeUnderground[hdrPassed];

        if (!special.isEmpty() && specialBlocks <= 0) {
            dirText = special;                       // 刚跨越交界：直接播报"进入/退出 XX隧道"
            dirColor = TEXT_ORANGE;
        } else if (nowDiag < tunnelNoticeUntil) {
            dirText = tunnelNotice;
            dirColor = TEXT_ORANGE;
        } else if (geo && headerInTunnel) {
            dirText = "隧道内 " + (geoTurnBlocks <= 3 ? "现在" : "前方" + geoTurnBlocks + "格") + geoTurnLabel;
            dirColor = TEXT_ORANGE;
        } else if (!special.isEmpty() && specialBlocks > 0) {
            dirText = "直行" + specialBlocks + "格" + special;
            dirColor = TEXT_ORANGE;
        } else if (geo && geoTurnBlocks <= 3) {
            dirText = "现在" + geoTurnLabel;
            dirColor = TEXT_ORANGE;
        } else if (blocksToTurn <= 3 && nextDir != NavRouteData.TurnDirection.STRAIGHT) {
            dirText = "现在" + turnLabel(nextDir);
            dirColor = TEXT_ORANGE;
        } else if (geo && geoTurnBlocks <= 12) {
            dirText = "前方" + geoTurnBlocks + "格" + geoTurnLabel;
            dirColor = TEXT_ORANGE;
        } else if (blocksToTurn <= 12 && nextDir != NavRouteData.TurnDirection.STRAIGHT) {
            dirText = "前方" + blocksToTurn + "格" + turnLabel(nextDir);
            dirColor = TEXT_ORANGE;
        } else if (geo) {
            dirText = "前方" + geoTurnBlocks + "格" + geoTurnLabel;
            dirColor = TEXT_ORANGE;
        } else if (hasAhead && (nextDir == NavRouteData.TurnDirection.STRAIGHT
                || aheadBlocks <= blocksToTurn)) {
            // 例如"直行50格进入 G11高速"；进入高速后这里自然回到普通直行提示
            dirText = "直行" + aheadBlocks + "格" + aheadAction;
            dirColor = TEXT_ORANGE;
        } else if (nextDir == NavRouteData.TurnDirection.STRAIGHT) {
            dirText = drivingAlongText(blocksToTurn, px, py, pz);
            dirColor = TEXT_WHITE;
        } else {
            dirText = blocksToTurn + "格后" + turnLabel(nextDir);
            dirColor = TEXT_WHITE;
        }
        // 诊断（每 2 秒一条）：直接记录 HUD 实际算出的进度与文字，
        // 用于确认路名/距离是否随行驶推进，避免再靠猜。
        long diagNow = System.currentTimeMillis();
        if (diagNow - lastHudDiagAt > 2000L) {
            lastHudDiagAt = diagNow;
            StringBuilder tun = new StringBuilder();
            for (int i = 0; i < routeUnderground.length; i++) tun.append(routeUnderground[i] ? '1' : '0');
            // 诊断还输出"玩家坐标 vs 被判定的那个路线点坐标"：一眼看出进度定位偏了多少。
            List<NavRouteData.RoutePoint> diagPts = NavRouteData.getPoints();
            int di = diagPts.isEmpty() ? -1
                : Math.max(0, Math.min(NavRouteData.getPassedIndex(), diagPts.size() - 1));
            NavRouteData.RoutePoint dp = di < 0 ? null : diagPts.get(di);
            String mePart = " me=(" + Math.round(px) + "," + Math.round(pz) + "," + Math.round(py) + ")";
            String rpPart = dp == null ? " rp=-" : (" rp=(" + Math.round(dp.x) + "," + Math.round(dp.z)
                + "," + Math.round(dp.y) + ") d=" + Math.round(Math.hypot(px - dp.x, pz - dp.z)));
            path.tracing.PathTracing.LOGGER.info("[NavDiag] passed=" + NavRouteData.getPassedIndex()
                + "/" + NavRouteData.getPoints().size()
                + " blocksToTurn=" + NavRouteData.getTotalDistance()
                + mePart + rpPart
                + " tun=" + tun
                + " text=" + dirText);
        }

        // 双层文字结构：第一层是主提示（转向 / 高速进出预告），占满可用宽度；
        // 第二层在主提示下面用小字写导航目的地，颜色保持蓝色。
        // 左侧留出导航箭头的位置，两行文字整体右移。
        final int BADGE_RESERVE = 20;
        final int ARROW_GUTTER = 24;
        int fullMax = Math.max(36, PANEL_W - PAD - BADGE_RESERVE);
        int textX = hx + ARROW_GUTTER;
        int textMax = Math.max(30, fullMax - ARROW_GUTTER);

        // 箭头方向：常态/隧道/直行向上；转弯按方向；匝道/出口按路线转折方向
        int arrowDeg = 0;
        if (!special.isEmpty() && specialAheadIndex >= 0
                && (special.contains("匝道") || special.contains("高架"))) {
            arrowDeg = transitionAngleDeg();
        } else if (geo) {
            arrowDeg = geoTurnDeg;                      // 几何转弯：直接给出 ±45 / ±90
        } else if (nextDir == NavRouteData.TurnDirection.LEFT) {
            arrowDeg = -90;
        } else if (nextDir == NavRouteData.TurnDirection.RIGHT) {
            arrowDeg = 90;
        } else if (alongBearingDeg != 0) {
            arrowDeg = alongBearingDeg;                 // 道路本身有偏向：箭头同步斜向
        }
        int arrowSize = 14;                             // 较上一版缩小 10%（原 16）
        int arrowCx = hx + ARROW_GUTTER / 2;
        int arrowCy = hy + 7;
        drawArrowIcon(ps, arrowCx, arrowCy, arrowSize, arrowDeg, TEXT_ORANGE);

        drawFittedText(ps, client, dirText, textX, hy, dirColor, textMax);

        String dest = NavRouteData.getDestination();
        if (dest != null && !dest.isEmpty()) {
            if (dest.length() > 8) dest = dest.substring(0, 7) + "..";
            drawSmallFittedText(ps, client, "导航到" + dest, textX, hy + 10, TEXT_BLUE, textMax);
        }

        renderSpeedBadge(ps, client, hx, hy, px, py, pz);
    }

    private static void renderHeaderIdle(PoseStack ps, Minecraft client, int hx, int hy) {
        client.font.drawShadow(ps, new TextComponent("实时地图"), hx, hy, TEXT_GRAY);
    }

    // Automobility 载具速度：该模组自带速度检测，getEffectiveSpeed() 返回米/秒（×3.6 = km/h）。
    // 与 MTR 一样按可选依赖处理：模组不在时不产生任何硬依赖。
    private static final Class<?> AUTOMOBILE_CLASS;
    private static final java.lang.reflect.Method AUTOMOBILE_GET_EFFECTIVE_SPEED;

    static {
        Class<?> cls = null;
        java.lang.reflect.Method method = null;
        try {
            cls = Class.forName("io.github.foundationgames.automobility.entity.AutomobileEntity");
            method = cls.getMethod("getEffectiveSpeed");
        } catch (Throwable ignored) {
            cls = null;
            method = null;
        }
        AUTOMOBILE_CLASS = cls;
        AUTOMOBILE_GET_EFFECTIVE_SPEED = method;
        if (cls == null) {
            path.tracing.PathTracing.LOGGER.info(
                "[PathTracing] 未检测到 Automobility，车速改用路线估算（格/tick × 72）");
        }
    }

    /**
     * 玩家速度 km/h。
     * Automobility 的 getEffectiveSpeed() 经字节码确认返回的是**格/tick**
     * （内部为 addedVelocity.length() / hSpeed / engineSpeed，都是 MC 速度单位），
     * 不是米/秒；换算 km/h 要 ×20 tick/s ×3.6 = ×72。
     * 非载具时用 NavRouteData.getSmoothedSpeed()（同样是格/tick）。
     */
    private static int playerSpeedKmh(Minecraft client) {
        double blocksPerTick = Double.NaN;
        if (AUTOMOBILE_CLASS != null && client != null && client.player != null) {
            Object vehicle = client.player.getVehicle();
            if (vehicle != null && AUTOMOBILE_CLASS.isInstance(vehicle)) {
                try {
                    Object value = AUTOMOBILE_GET_EFFECTIVE_SPEED.invoke(vehicle);
                    if (value instanceof Number) blocksPerTick = ((Number) value).doubleValue();
                } catch (Throwable ignored) {
                    blocksPerTick = Double.NaN;
                }
            }
        }
        if (Double.isNaN(blocksPerTick) || blocksPerTick < 0) {
            blocksPerTick = NavRouteData.getSmoothedSpeed();
        }
        int kmh = (int) Math.round(blocksPerTick * 20.0 * 3.6);
        return Math.max(0, Math.min(400, kmh));
    }

    private static void renderSpeedBadge(PoseStack ps, Minecraft client,
                                          int hx, int hy, double px, double py, double pz) {
        int speedLimit = getCurrentSpeedLimit(px, py, pz);
        // 玩家速度换算 km/h：Automobility 的 getEffectiveSpeed() 本身就是米/秒 → ×3.6
        int kmh = playerSpeedKmh(client);

        if (speedLimit > 0) {
            int badgeR = 7;                                // 放大一点（原 6）
            int badgeCx = hx + MAP_W - PAD - badgeR - 1;
            int badgeCy = hy + HEADER_H - badgeR - 1;      // 再下移一点

            fillCircle(ps, badgeCx, badgeCy, badgeR, SPEED_RED);
            fillCircle(ps, badgeCx, badgeCy, badgeR - 1, SPEED_RED);
            fillCircle(ps, badgeCx, badgeCy, badgeR - 2, SPEED_BG);

            // 限速数字放大 1.15 倍
            String speedStr = String.valueOf(speedLimit);
            float numScale = 1.15f;
            int sw = Math.round(client.font.width(speedStr) * numScale);
            ps.pushPose();
            ps.translate(badgeCx - sw / 2f + 1, badgeCy - client.font.lineHeight * numScale / 2f + 1, 0);
            ps.scale(numScale, numScale, 1f);
            client.font.draw(ps, new TextComponent(speedStr), 0, 0, 0xFF000000);
            ps.popPose();

            // 限速标志上方显示玩家速度：平常白色，超过限速变红。
            // 字号缩到 0.62 倍并右贴限速牌——原来与信息文字同尺寸且左伸，会压到导航信息上。
            boolean over = kmh > speedLimit;
            String mine = kmh + " km/h";
            float speedScale = 0.62f;
            int scaled = Math.round(client.font.width(mine) * speedScale);
            int tx = badgeCx + badgeR - scaled + 1;
            ps.pushPose();
            ps.translate(tx, badgeCy - badgeR - 10, 0);
            ps.scale(speedScale, speedScale, 1f);
            client.font.drawShadow(ps, new TextComponent(mine), 0, 0, over ? SPEED_RED : TEXT_WHITE);
            ps.popPose();
        }
    }

    private static int getCurrentSpeedLimit(double px, double py, double pz) {
        List<RoadDataLoader.RoadSegment> roads = RoadDataLoader.loadRoadSegments();
        double nearestScore = Double.MAX_VALUE;
        double nearestHorizontalDistSq = Double.MAX_VALUE;
        RoadDataLoader.RoadSegment nearest = null;
        for (RoadDataLoader.RoadSegment seg : roads) {
            double dx = seg.endX - seg.startX, dz = seg.endZ - seg.startZ;
            double lenSq = dx * dx + dz * dz;
            double t = lenSq < 1e-9 ? 0.0
                : Math.max(0.0, Math.min(1.0,
                    ((px - seg.startX) * dx + (pz - seg.startZ) * dz) / lenSq));
            double roadX = seg.startX + dx * t, roadZ = seg.startZ + dz * t;
            double horizontalDistSq = (px - roadX) * (px - roadX) + (pz - roadZ) * (pz - roadZ);
            double roadY = seg.startY + (seg.endY - seg.startY) * t;
            double verticalDist = Double.isFinite(roadY) ? py - roadY : 0.0;
            double score = horizontalDistSq + verticalDist * verticalDist * 0.25;
            if (score < nearestScore) {
                nearestScore = score;
                nearestHorizontalDistSq = horizontalDistSq;
                nearest = seg;
            }
        }
        if (nearest == null) return 0;
        double roadRadius = nearest.roadWidth / 2.0;
        if (nearestHorizontalDistSq > roadRadius * roadRadius) return 0;
        return nearest.speedLimit;
    }

    private static String turnLabel(NavRouteData.TurnDirection dir) {
        switch (dir) {
            case LEFT: return "左转";
            case RIGHT: return "右转";
            case BRIDGE_UP: return "上桥";
            case BRIDGE_DOWN: return "下高架桥";
            case TUNNEL_ENTER: return "进入隧道";
            case TUNNEL_EXIT: return "出隧道";
            case RAMP_LEFT: return "向左进入匝道";
            case RAMP_RIGHT: return "向右进入匝道";
            case RAMP_STRAIGHT: return "直行进入匝道";
            default: return "直行";
        }
    }

    // ==================== 地图核心 ====================
    // 新方案：玩家在局部原点 (0,0)，PoseStack 居中+旋转，分别计算 X/Z 渲染范围
    // 这样旋转时 X 和 Z 分别扩容，彻底消除空隙，且方格不变形

    private static void renderMap(PoseStack ps, Minecraft client,
                                   int mapX, int mapY, double px, double pz,
                                   float yaw, boolean navActive) {
        // 边框 + 背景
        GuiComponent.fill(ps, mapX - 1, mapY - 1, mapX + MAP_W + 1, mapY + MAP_H + 1, MAP_BORDER);
        GuiComponent.fill(ps, mapX, mapY, mapX + MAP_W, mapY + MAP_H, BG_MAP);

        double sc = MAP_W / WORLD_W; // 动态像素比例，随比例尺变化

        // 旋转后矩形 MAP_W×MAP_H 需要的局部坐标包围盒半范围（世界单位）
        double yawRad = Math.toRadians(yaw);
        double absCos = Math.abs(Math.cos(yawRad));
        double absSin = Math.abs(Math.sin(yawRad));
        double halfW_world = (WORLD_W / 2.0 * absCos + WORLD_H / 2.0 * absSin) * 1.02;
        double halfZ_world = (WORLD_W / 2.0 * absSin + WORLD_H / 2.0 * absCos) * 1.02;

        // 局部像素坐标范围
        int lMinX = (int) Math.floor(-halfW_world * sc);
        int lMaxX = (int) Math.ceil( halfW_world * sc);
        int lMinZ = (int) Math.floor(-halfZ_world * sc);
        int lMaxZ = (int) Math.ceil( halfZ_world * sc);

        // Scissor 裁剪到地图矩形
        double guiScale = client.getWindow().getGuiScale();
        int fbH = client.getWindow().getHeight();
        RenderSystem.enableScissor(
            (int)(mapX * guiScale),
            fbH - (int)((mapY + MAP_H) * guiScale),
            (int)(MAP_W * guiScale),
            (int)(MAP_H * guiScale)
        );

        // 裁剪与坐标栈必须成对收尾：绘制中途抛出的异常会被上层 try/catch 记入日志，
        // 但若不在 finally 里恢复，scissor 会一直开着把整个 GUI 裁到地图矩形内，
        // 坐标栈也会把随后的 HUD 画到错误位置。
        try {
            ps.pushPose();
            try {
                // 3. 居中到地图中心
                ps.translate(mapX + MAP_W / 2f, mapY + MAP_H / 2f, 0);
                // 2. 旋转：上 = 玩家前方
                ps.mulPose(Vector3f.ZP.rotationDegrees(180f - yaw));
                // 1. 局部坐标：(0,0) = 玩家位置，比例 sc

                drawGrid(ps, px, pz, halfW_world, halfZ_world, lMinX, lMaxX, lMinZ, lMaxZ, sc);
                drawBuildings(ps, px, pz, halfW_world, halfZ_world, sc);
                drawRoads(ps, px, pz, halfW_world, halfZ_world, sc);

                if (navActive) {
                    drawNavRouteOverlay(ps, px, pz, halfW_world, halfZ_world, sc);
                }
            } finally {
                ps.popPose();
            }

            // 玩家三角：在旋转层外绘制，始终指向屏幕正上方
            ps.pushPose();
            try {
                ps.translate(mapX + MAP_W / 2f, mapY + MAP_H / 2f, 0);
                drawPlayerTriangle(ps, 180f);
            } finally {
                ps.popPose();
            }
        } finally {
            RenderSystem.disableScissor();
        }
    }

    /** 局部坐标系网格 */
    private static void drawGrid(PoseStack ps, double px, double pz,
                                  double halfW, double halfZ,
                                  int lMinX, int lMaxX, int lMinZ, int lMaxZ, double sc) {
        double gsx = Math.floor((px - halfW) / GRID_STEP) * GRID_STEP;
        double gsz = Math.floor((pz - halfZ) / GRID_STEP) * GRID_STEP;

        int count = 0;
        for (double wx = gsx; wx <= px + halfW; wx += GRID_STEP) {
            int lx = (int) Math.round((wx - px) * sc);
            int color = (count % 5 == 0) ? GRID_BOLD : GRID_LINE;
            GuiComponent.fill(ps, lx, lMinZ, lx + 1, lMaxZ, color);
            count++;
        }
        count = 0;
        for (double wz = gsz; wz <= pz + halfZ; wz += GRID_STEP) {
            int lz = (int) Math.round((wz - pz) * sc);
            int color = (count % 5 == 0) ? GRID_BOLD : GRID_LINE;
            GuiComponent.fill(ps, lMinX, lz, lMaxX, lz + 1, color);
            count++;
        }
    }

    /** 存档建筑的轻量伪 3D 渲染；建筑在道路下方，避免遮挡导航信息。 */
    private static void drawBuildings(PoseStack ps, double px, double pz,
                                      double halfW, double halfZ, double sc) {
        List<RoadDataLoader.BuildingShape> buildings = RoadDataLoader.loadBuildingShapes();
        final int topOffsetX = 2;
        final int topOffsetZ = -3;
        final int shadowOffsetX = 3;
        final int shadowOffsetZ = 3;
        for (RoadDataLoader.BuildingShape building : buildings) {
            int count = Math.min(building.x.length, building.z.length);
            if (count < 3) continue;
            double minX = Double.MAX_VALUE, maxX = -Double.MAX_VALUE;
            double minZ = Double.MAX_VALUE, maxZ = -Double.MAX_VALUE;
            for (int i = 0; i < count; i++) {
                minX = Math.min(minX, building.x[i]); maxX = Math.max(maxX, building.x[i]);
                minZ = Math.min(minZ, building.z[i]); maxZ = Math.max(maxZ, building.z[i]);
            }
            if (maxX < px - halfW || minX > px + halfW
                    || maxZ < pz - halfZ || minZ > pz + halfZ) continue;

            ensureBuildingBuffers(count);
            int[] baseX = buildingBaseX;
            int[] baseZ = buildingBaseZ;
            int[] topX = buildingTopX;
            int[] topZ = buildingTopZ;
            int[] shadowX = buildingShadowX;
            int[] shadowZ = buildingShadowZ;
            for (int i = 0; i < count; i++) {
                baseX[i] = (int) Math.round((building.x[i] - px) * sc);
                baseZ[i] = (int) Math.round((building.z[i] - pz) * sc);
                topX[i] = baseX[i] + topOffsetX;
                topZ[i] = baseZ[i] + topOffsetZ;
                shadowX[i] = baseX[i] + shadowOffsetX;
                shadowZ[i] = baseZ[i] + shadowOffsetZ;
            }

            fillPolygon(ps, shadowX, shadowZ, count, BLD_SHADOW);
            for (int i = 0; i < count; i++) {
                int next = (i + 1) % count;
                int[] wallX = buildingWallX;
                int[] wallZ = buildingWallZ;
                wallX[0] = baseX[i]; wallX[1] = baseX[next]; wallX[2] = topX[next]; wallX[3] = topX[i];
                wallZ[0] = baseZ[i]; wallZ[1] = baseZ[next]; wallZ[2] = topZ[next]; wallZ[3] = topZ[i];
                int edgeDx = baseX[next] - baseX[i];
                int edgeDz = baseZ[next] - baseZ[i];
                int wallColor = Math.abs(edgeDx) >= Math.abs(edgeDz)
                    ? BLD_SIDE_LIGHT : BLD_SIDE_DARK;
                fillPolygon(ps, wallX, wallZ, 4, wallColor);
            }
            fillPolygon(ps, topX, topZ, count, buildingTopColor(building.type));
            for (int i = 0; i < count; i++) {
                int next = (i + 1) % count;
                bresenhamLine(ps, topX[i], topZ[i], topX[next], topZ[next], 1, BLD_OUTLINE);
            }
        }
    }

    /** 建筑图标由网页按分类选择；游戏 HUD 用同一分类决定屋顶色。 */
    private static int buildingTopColor(String type) {
        if (type == null) return BLD_TOP;
        switch (type.toUpperCase()) {
            case "RESIDENTIAL": return 0xFFD7E5F2;
            case "LODGING": return 0xFFE4DDF2;
            case "MEDICAL": return 0xFFF2D7D9;
            case "EDUCATION": return 0xFFD7E9EE;
            case "COMMERCIAL": return 0xFFF2E1C9;
            case "DINING": return 0xFFF1D6C8;
            case "GOVERNMENT": return 0xFFE5DFD3;
            case "TRANSPORT": return 0xFFD5E3EF;
            case "CULTURE": return 0xFFE6DCF0;
            case "SPORTS": return 0xFFD8EAD9;
            case "SCENIC": return 0xFFD7EBD8;
            case "INDUSTRIAL": return 0xFFD1D6DC;
            case "PARKING": return 0xFFD8DEE5;
            case "RELIGIOUS": return 0xFFEDE4CF;
            default: return BLD_TOP;
        }
    }

    /** 扫描线多边形填充，兼容凹形建筑边界。 */
    private static void fillPolygon(PoseStack ps, int[] xs, int[] ys, int count, int color) {
        if (count < 3) return;
        int minY = ys[0], maxY = ys[0];
        for (int i = 1; i < count; i++) {
            minY = Math.min(minY, ys[i]);
            maxY = Math.max(maxY, ys[i]);
        }
        // 复用交点缓冲：原先每次调用都新建 ArrayList<Integer> 并把每个交点装箱。
        if (intersectionScratch.length < count) intersectionScratch = new int[count];
        int[] intersections = intersectionScratch;
        for (int y = minY; y <= maxY; y++) {
            int intersectionCount = 0;
            for (int i = 0; i < count; i++) {
                int next = (i + 1) % count;
                int y1 = ys[i], y2 = ys[next];
                if (y1 == y2) continue;
                if (y < Math.min(y1, y2) || y >= Math.max(y1, y2)) continue;
                double t = (y - y1) / (double) (y2 - y1);
                if (intersectionCount < intersections.length) {
                    intersections[intersectionCount++] =
                        (int) Math.round(xs[i] + (xs[next] - xs[i]) * t);
                }
            }
            Arrays.sort(intersections, 0, intersectionCount);
            for (int i = 0; i + 1 < intersectionCount; i += 2) {
                GuiComponent.fill(ps, intersections[i], y,
                    intersections[i + 1] + 1, y + 1, color);
            }
        }
    }

    /** 局部坐标系道路 */
    private static void drawRoads(PoseStack ps, double px, double pz,
                                   double halfW, double halfZ, double sc) {
        // 一轮遍历把道路分进 12 个桶（高度层 × 等级），替代原先每帧 24 次全量过滤扫描。
        // 桶内保持缓存列表原有顺序、外层循环顺序不变，因此绘制顺序与像素输出与原先完全一致。
        // loadRoadSegments() 返回的是不可变缓存列表，直接遍历即可，无需每帧复制一份。
        for (List<RoadDataLoader.RoadSegment> bucket : roadBuckets) bucket.clear();
        oneWayRoads.clear();
        for (RoadDataLoader.RoadSegment seg : RoadDataLoader.loadRoadSegments()) {
            int elevation = elevationDrawPriority(seg.elevationLayer);
            int priority = roadDrawPriority(seg.level);
            if (elevation >= 0 && elevation < ROAD_BUCKET_ELEVATIONS
                    && priority >= 0 && priority < ROAD_BUCKET_PRIORITIES) {
                roadBuckets.get(elevation * ROAD_BUCKET_PRIORITIES + priority).add(seg);
            }
            if (seg.oneWay && !seg.crossLayer) oneWayRoads.add(seg);
        }

        double worldMinX = px - halfW, worldMaxX = px + halfW;
        double worldMinZ = pz - halfZ, worldMaxZ = pz + halfZ;

        // 每个道路等级都分成“统一描边、统一填色”两遍绘制。
        // 同等级道路的路面会覆盖彼此在交汇点内部的描边，消除黑色切线和尖角；
        // 高等级道路整层后画，仍然保持跨越低等级道路的视觉层级。
        for (int elevation = 0; elevation < ROAD_BUCKET_ELEVATIONS; elevation++) {
            for (int priority = 0; priority < ROAD_BUCKET_PRIORITIES; priority++) {
                List<RoadDataLoader.RoadSegment> bucket =
                    roadBuckets.get(elevation * ROAD_BUCKET_PRIORITIES + priority);
                for (RoadDataLoader.RoadSegment seg : bucket) {
                    drawRoadLayerSegment(ps, seg, px, pz, sc,
                        worldMinX, worldMaxX, worldMinZ, worldMaxZ, true);
                }
                for (RoadDataLoader.RoadSegment seg : bucket) {
                    drawRoadLayerSegment(ps, seg, px, pz, sc,
                        worldMinX, worldMaxX, worldMinZ, worldMaxZ, false);
                }
            }
        }
        for (RoadDataLoader.RoadSegment seg : oneWayRoads) {
            drawOneWayArrow(ps, seg, px, pz, sc,
                worldMinX, worldMaxX, worldMinZ, worldMaxZ);
        }
    }

    private static void drawOneWayArrow(PoseStack ps, RoadDataLoader.RoadSegment seg,
                                         double px, double pz, double sc,
                                         double worldMinX, double worldMaxX,
                                         double worldMinZ, double worldMaxZ) {
        if (seg.endX < worldMinX && seg.startX < worldMinX) return;
        if (seg.endX > worldMaxX && seg.startX > worldMaxX) return;
        if (seg.endZ < worldMinZ && seg.startZ < worldMinZ) return;
        if (seg.endZ > worldMaxZ && seg.startZ > worldMaxZ) return;
        double sx = (seg.startX - px) * sc, sz = (seg.startZ - pz) * sc;
        double ex = (seg.endX - px) * sc, ez = (seg.endZ - pz) * sc;
        double dx = ex - sx, dz = ez - sz;
        double length = Math.hypot(dx, dz);
        if (length < 1.0) return;
        double ux = dx / length, uz = dz / length;
        int tipX = (int) Math.round((sx + ex) / 2.0 + ux * 5.0);
        int tipZ = (int) Math.round((sz + ez) / 2.0 + uz * 5.0);
        double backX = (sx + ex) / 2.0 - ux * 3.0;
        double backZ = (sz + ez) / 2.0 - uz * 3.0;
        int leftX = (int) Math.round(backX - uz * 3.5);
        int leftZ = (int) Math.round(backZ + ux * 3.5);
        int rightX = (int) Math.round(backX + uz * 3.5);
        int rightZ = (int) Math.round(backZ - ux * 3.5);
        bresenhamLine(ps, leftX, leftZ, tipX, tipZ, 3, RD_ONE_WAY_ARROW_EDGE);
        bresenhamLine(ps, rightX, rightZ, tipX, tipZ, 3, RD_ONE_WAY_ARROW_EDGE);
        bresenhamLine(ps, leftX, leftZ, tipX, tipZ, 1, RD_ONE_WAY_ARROW);
        bresenhamLine(ps, rightX, rightZ, tipX, tipZ, 1, RD_ONE_WAY_ARROW);
    }

    private static void drawRoadLayerSegment(PoseStack ps, RoadDataLoader.RoadSegment seg,
                                              double px, double pz, double sc,
                                              double worldMinX, double worldMaxX,
                                              double worldMinZ, double worldMaxZ,
                                              boolean edgePass) {
        if (seg.endX < worldMinX && seg.startX < worldMinX) return;
        if (seg.endX > worldMaxX && seg.startX > worldMaxX) return;
        if (seg.endZ < worldMinZ && seg.startZ < worldMinZ) return;
        if (seg.endZ > worldMaxZ && seg.startZ > worldMaxZ) return;

        int sx = (int) Math.round((seg.startX - px) * sc);
        int sz = (int) Math.round((seg.startZ - pz) * sc);
        int ex = (int) Math.round((seg.endX - px) * sc);
        int ez = (int) Math.round((seg.endZ - pz) * sc);
        int thick = roadPixelWidth(seg.roadWidth);
        if (!seg.crossLayer && "UNDERGROUND".equals(seg.elevationLayer)) {
            if (!edgePass) dashedLine(ps, sx, sz, ex, ez, Math.max(thick + 3, 3), 4, 3, RD_UNDERGROUND);
            return;
        }
        if (!seg.crossLayer && "ELEVATED".equals(seg.elevationLayer)) thick = Math.max(1, thick - 1);
        int fillClr;
        int edgeClr;
        switch (seg.level) {
            case HIGHWAY:
                fillClr = RD_HIGHWAY; edgeClr = RD_EDGE_HWY; break;
            case EXPRESSWAY:
                fillClr = RD_EXPRESSWAY; edgeClr = RD_EDGE_EXP; break;
            case STRATEGIC_ROUTE:
                fillClr = RD_STRATEGIC; edgeClr = RD_EDGE_STR; break;
            case LANE:
                fillClr = RD_LANE; edgeClr = 0; break;
            default:
                fillClr = RD_REGULAR; edgeClr = RD_EDGE_REG; break;
        }
        if (seg.crossLayer) fillClr = RD_CROSS_LAYER;

        if (edgePass) {
            if (!seg.crossLayer && "ELEVATED".equals(seg.elevationLayer)) {
                bresenhamLine(ps, sx + 2, sz + 2, ex + 2, ez + 2,
                    Math.max(thick + 3, 3), RD_ELEV_SHADOW);
            }
            if (edgeClr == 0) return;
            // 高速公路与普通道路同样用 +2 描边：之前高速是 +1，只比填充宽 1px，
            // 居中取整后经常有一侧（尤其左侧）看不到黑边
            int edgeThickness = (seg.level == RoadDataLoader.RoadLevel.REGULAR_ROAD
                || seg.level == RoadDataLoader.RoadLevel.HIGHWAY) ? thick + 2 : thick + 1;
            bresenhamLine(ps, sx, sz, ex, ez, Math.max(edgeThickness, 2), edgeClr);
        } else {
            bresenhamLine(ps, sx, sz, ex, ez, Math.max(thick, 1), fillClr);
        }
    }

    private static int elevationDrawPriority(String layer) {
        if ("UNDERGROUND".equals(layer)) return 0;
        if ("ELEVATED".equals(layer)) return 2;
        return 1;
    }

    private static int roadDrawPriority(RoadDataLoader.RoadLevel level) {
        switch (level) {
            case LANE: return 0;
            case REGULAR_ROAD: return 1;
            case STRATEGIC_ROUTE: return 2;
            case EXPRESSWAY: return 3;
            case HIGHWAY: return 4;
            default: return 1;
        }
    }

    private static int roadPixelWidth(double roadWidth) {
        return Math.max(2, (int) Math.round(roadWidth * MAP_W / WORLD_W));
    }

    // ==================== 玩家小三角（旋转图层内部） ====================
    // 局部坐标（X已取反与demo一致），经旋转后顶点始终指向玩家前方
    // tip=(4*sin, 4*cos), base_ctr=(-2*sin, -2*cos), perp=(-2*cos, 2*sin)

    private static void drawPlayerTriangle(PoseStack ps, float yaw) {
        double rad = Math.toRadians(yaw);
        float sin = (float) Math.sin(rad);
        float cos = (float) Math.cos(rad);
        int tx = Math.round(4f * sin);
        int ty = Math.round(4f * cos);
        int bx = Math.round(-2f * sin);
        int by = Math.round(-2f * cos);
        int px = Math.round(-2f * cos);
        int py = Math.round(2f * sin);
        fillTriangle(ps, tx, ty, bx + px, by + py, bx - px, by - py, PLAYER_GREEN);
    }

    /** 扫描线填充三角形 */
    private static void fillTriangle(PoseStack ps, int x1, int y1, int x2, int y2,
                                      int x3, int y3, int color) {
        if (y1 > y2) { int t; t = x1; x1 = x2; x2 = t; t = y1; y1 = y2; y2 = t; }
        if (y1 > y3) { int t; t = x1; x1 = x3; x3 = t; t = y1; y1 = y3; y3 = t; }
        if (y2 > y3) { int t; t = x2; x2 = x3; x3 = t; t = y2; y2 = y3; y3 = t; }

        for (int y = y1; y <= y3; y++) {
            float t = (y3 == y1) ? 0 : (float)(y - y1) / (y3 - y1);
            int xA = Math.round(x1 + (x3 - x1) * t);
            int xB;
            if (y <= y2 && y2 != y1) {
                float t2 = (float)(y - y1) / (y2 - y1);
                xB = Math.round(x1 + (x2 - x1) * t2);
            } else if (y3 != y2) {
                float t2 = (float)(y - y2) / (y3 - y2);
                xB = Math.round(x2 + (x3 - x2) * t2);
            } else {
                xB = x2;
            }
            if (xA > xB) { int tmp = xA; xA = xB; xB = tmp; }
            GuiComponent.fill(ps, xA, y, xB + 1, y + 1, color);
        }
    }

    // ==================== 导航路线（局部坐标） ====================

    /** 玩家判定为\"在道路上\"的最大距离（平方），约 5 格 */
    /** 玩家三角形周围预留的屏幕像素，绿线从此前方开始。 */
    private static final double PLAYER_ROUTE_GAP_PX = 8.0;

    private static final class RouteProjection {
        final int segmentIndex;
        final double x, z, distanceSq, corridorRadiusSq;

        RouteProjection(int segmentIndex, double x, double z,
                        double distanceSq, double corridorRadiusSq) {
            this.segmentIndex = segmentIndex;
            this.x = x;
            this.z = z;
            this.distanceSq = distanceSq;
            this.corridorRadiusSq = corridorRadiusSq;
        }

        boolean isInsideRoad() { return distanceSq <= corridorRadiusSq; }
    }

    private static void drawNavRouteOverlay(PoseStack ps,
                                              double px, double pz,
                                              double halfW, double halfZ, double sc) {
        List<NavRouteData.RoutePoint> rpts = NavRouteData.getPoints();
        int startIdx = NavRouteData.getPassedIndex();
        if (rpts.isEmpty()) return;

        int endIdx = rpts.size() - 1;
        int roadStartIdx = Math.max(0, Math.min(NavRouteData.getRoadStartIndex(), endIdx));
        int roadEndIdx = Math.max(roadStartIdx, Math.min(NavRouteData.getRoadEndIndex(), endIdx));

        List<RoadDataLoader.RoadSegment> roads = RoadDataLoader.loadRoadSegments();
        RouteProjection projection = findClosestRouteProjection(
            px, pz, rpts, roadStartIdx, roadEndIdx, roads);
        if (projection == null) return;

        // 只有真正离开路线道路宽度后才显示红色虚线。
        if (!projection.isInsideRoad()) {
            if (startIdx >= roadEndIdx && roadEndIdx < endIdx) {
                NavRouteData.RoutePoint destPt = rpts.get(endIdx);
                int dLx = (int) Math.round((destPt.x - px) * sc);
                int dLz = (int) Math.round((destPt.z - pz) * sc);
                bresenhamLine(ps, 0, 0, dLx, dLz, 2, DASH_RED);
            } else {
                int pLx = (int) Math.round((projection.x - px) * sc);
                int pLz = (int) Math.round((projection.z - pz) * sc);
                bresenhamLine(ps, 0, 0, pLx, pLz, 2, DASH_RED);
            }
            return;
        }

        // 从玩家当前所在的实时投影路段开始绘制；玩家后退时索引也会自然后退。
        for (int i = projection.segmentIndex; i < roadEndIdx; i++) {
            NavRouteData.RoutePoint a = rpts.get(i), b = rpts.get(i + 1);
            int greenW = findRoadPixelWidth(i, a.x, a.z, b.x, b.z, roads);
            if (greenW < 1) greenW = 1;
            int bLx = (int) Math.round((b.x - px) * sc);
            int bLz = (int) Math.round((b.z - pz) * sc);
            int aLx;
            int aLz;
            if (i == projection.segmentIndex) {
                int pLx = (int) Math.round((projection.x - px) * sc);
                int pLz = (int) Math.round((projection.z - pz) * sc);
                double connectorLen = Math.hypot(pLx, pLz);
                if (connectorLen >= PLAYER_ROUTE_GAP_PX) {
                    aLx = (int) Math.round(pLx * PLAYER_ROUTE_GAP_PX / connectorLen);
                    aLz = (int) Math.round(pLz * PLAYER_ROUTE_GAP_PX / connectorLen);
                    bresenhamLine(ps, aLx, aLz, pLx, pLz, greenW + 1, ROUTE_GREEN_GLOW);
                    bresenhamLine(ps, aLx, aLz, pLx, pLz, greenW, ROUTE_GREEN);
                    aLx = pLx;
                    aLz = pLz;
                } else {
                    double routeLen = Math.hypot(bLx - pLx, bLz - pLz);
                    double remainingGap = PLAYER_ROUTE_GAP_PX - connectorLen;
                    if (routeLen <= remainingGap) continue;
                    aLx = (int) Math.round(pLx + (bLx - pLx) * remainingGap / routeLen);
                    aLz = (int) Math.round(pLz + (bLz - pLz) * remainingGap / routeLen);
                }
            } else {
                aLx = (int) Math.round((a.x - px) * sc);
                aLz = (int) Math.round((a.z - pz) * sc);
            }

            bresenhamLine(ps, aLx, aLz, bLx, bLz, greenW + 1, ROUTE_GREEN_GLOW);
            bresenhamLine(ps, aLx, aLz, bLx, bLz, greenW, ROUTE_GREEN);
        }
    }

    /** 查找玩家在整条规划道路上的实时最近投影，并按道路宽度判断是否仍在道路范围内。 */
    private static RouteProjection findClosestRouteProjection(
            double px, double pz, List<NavRouteData.RoutePoint> rpts,
            int roadStartIdx, int roadEndIdx, List<RoadDataLoader.RoadSegment> roads) {
        RouteProjection best = null;
        for (int i = roadStartIdx; i < roadEndIdx; i++) {
            NavRouteData.RoutePoint a = rpts.get(i), b = rpts.get(i + 1);
            double dx = b.x - a.x, dz = b.z - a.z;
            double lenSq = dx * dx + dz * dz;
            if (lenSq < 1e-9) continue;
            double t = ((px - a.x) * dx + (pz - a.z) * dz) / lenSq;
            t = Math.max(0.0, Math.min(1.0, t));
            double projX = a.x + dx * t, projZ = a.z + dz * t;
            double ddx = px - projX, ddz = pz - projZ;
            double distanceSq = ddx * ddx + ddz * ddz;
            RoadDataLoader.RoadSegment road = findMatchingRoadSegmentFor(i, a.x, a.z, b.x, b.z, roads);
            double roadWidth = road == null ? 6.0 : road.roadWidth;
            double radius = roadWidth / 2.0;
            RouteProjection candidate = new RouteProjection(
                i, projX, projZ, distanceSq, radius * radius);
            if (best == null || candidate.distanceSq < best.distanceSq) best = candidate;
        }
        return best;
    }

    /**
     * 按路线段索引缓存的匹配道路。匹配算法本身未做任何改动，
     * 只是把"同一段每帧重复全量扫描道路"的结果记下来，路线或道路一变就整表失效。
     */
    /** 最近一帧玩家的 Y：供"路线点→道路"匹配判断层高（同走廊的地面/地下段只能靠高度区分）。 */
    private static double lastPlayerY = Double.NaN;

    private static RoadDataLoader.RoadSegment findMatchingRoadSegmentFor(
            int segmentIndex, double ax, double az, double bx, double bz,
            List<RoadDataLoader.RoadSegment> roads) {
        long routeRevision = NavRouteData.getRevision();
        long roadRevision = RoadDataLoader.getRevision();
        // 高度参与匹配后，玩家所在层（按 16 格分桶）也要进入缓存键，
        // 否则在同走廊的地面/地下段之间会拿到过期结果。
        int yBucket = Double.isNaN(lastPlayerY) ? 0 : (int) Math.floor(lastPlayerY / 16.0);
        if (routeRevision != roadMatchRouteRevision || roadRevision != roadMatchRoadRevision
                || yBucket != roadMatchYBucket) {
            roadMatchRouteRevision = routeRevision;
            roadMatchRoadRevision = roadRevision;
            roadMatchYBucket = yBucket;
            roadMatchCache.clear();
        }
        Optional<RoadDataLoader.RoadSegment> cached = roadMatchCache.get(segmentIndex);
        if (cached != null) return cached.orElse(null);
        RoadDataLoader.RoadSegment matched = findMatchingRoadSegment(ax, az, bx, bz, roads);
        roadMatchCache.put(segmentIndex, Optional.ofNullable(matched));
        return matched;
    }

    private static int findRoadPixelWidth(int segmentIndex, double ax, double az, double bx, double bz,
                                           List<RoadDataLoader.RoadSegment> roads) {
        RoadDataLoader.RoadSegment best = findMatchingRoadSegmentFor(segmentIndex, ax, az, bx, bz, roads);
        if (best != null) return roadPixelWidth(best.roadWidth);
        return roadPixelWidth(6.0);
    }

    /**
     * 路线段 → 道路段的匹配。
     * 原实现只用路线段**中点**取最近道路、且不校验走向，因此：
     *   ① 一条路线段跨越两条路（例如先走 G5 再并入 S204）时整段只认其中一条；
     *   ② 旁边平行或横穿的更近的道路会把正确道路挤掉。
     * 于是导航会长时间显示错误路名。改为"沿路线段多点采样 + 走向一致性校验 + 最差距离限制"。
     */
    private static RoadDataLoader.RoadSegment findMatchingRoadSegment(
            double ax, double az, double bx, double bz,
            List<RoadDataLoader.RoadSegment> roads) {
        double rdx = bx - ax, rdz = bz - az;
        double rLen = Math.hypot(rdx, rdz);
        if (rLen < 1e-6) return null;
        final int SAMPLES = 5;
        final double MAX_SAMPLE_DIST_SQ = 144.0;      // 任一点超过 12 格就不算同一条道路
        double bestScore = Double.MAX_VALUE;
        RoadDataLoader.RoadSegment best = null;
        for (RoadDataLoader.RoadSegment seg : roads) {
            double sdx = seg.endX - seg.startX, sdz = seg.endZ - seg.startZ;
            double sLen = Math.hypot(sdx, sdz);
            if (sLen < 1e-6) continue;
            // 走向一致性：道路必须与路线走向基本平行（允许双向，故取绝对值）
            double align = Math.abs((rdx * sdx + rdz * sdz) / (rLen * sLen));
            if (align < 0.6) continue;
            double sum = 0.0, worst = 0.0;
            for (int k = 0; k < SAMPLES; k++) {
                double t = (k + 0.5) / SAMPLES;
                double d = pointToSegmentDistSq(ax + rdx * t, az + rdz * t,
                    seg.startX, seg.startZ, seg.endX, seg.endZ);
                sum += d;
                if (d > worst) worst = d;
            }
            if (worst > MAX_SAMPLE_DIST_SQ) continue;
            double score = sum / SAMPLES + worst * 0.5;   // 平均距离 + 最差距离的加权
            // 注意：这里**不能**用高度区分图层。实测该存档的"隧道"与地面同高
            // （图层默认 52/64/76 只是编辑器常量，玩家地表在 y≈100），
            // 加高度权重反而会把重叠的地面段推向胜出，导致隧道内显示"沿 XX 高速"。
            boolean undergroundSeg = "UNDERGROUND".equals(seg.elevationLayer);
            // 平局（分差很小）时优先地下段：隧道与地面段水平常只差 1~2 格，
            // 且两条路端点重合（例如 S204 隧道口与东治路）。
            if (score < bestScore - 3.0 || (Math.abs(score - bestScore) <= 3.0
                    && undergroundSeg && best != null
                    && !"UNDERGROUND".equals(best.elevationLayer))) {
                bestScore = score;
                best = seg;
            }
        }
        return best;
    }

    // ==================== 底部 ====================

    private static void renderFooter(PoseStack ps, Minecraft client,
                                      int fx, int fy, double px, double pz, boolean navActive) {
        if (client.level != null) {
            long dayTime = client.level.getDayTime() % 24000;
            int hours = (int) ((dayTime / 1000 + 6) % 24);
            int minutes = (int) ((dayTime % 1000) / 1000.0 * 60);
            client.font.drawShadow(ps, new TextComponent(String.format("%02d:%02d", hours, minutes)),
                fx, fy, TEXT_GRAY);
        }
        if (navActive) {
            updateSpeedHistory();
            double avgSpeed = getAverageSpeed();
            double remaining = NavRouteData.getTotalDistance() - getTraveledDist(px, pz);
            if (avgSpeed > 0.1 && remaining > 0) {
                double seconds = remaining / avgSpeed;
                int mins = (int) (seconds / 60), secs = (int) (seconds % 60);
                String eta = String.format("%d分%02d秒", mins, secs);
                int ew = client.font.width(eta);
                client.font.drawShadow(ps, new TextComponent(eta), fx + MAP_W - ew, fy, TEXT_GREEN);
            }
        }
    }

    private static void updateSpeedHistory() {
        double speed = NavRouteData.getSmoothedSpeed();
        speedHistory[speedHistoryIdx] = speed;
        speedHistoryIdx = (speedHistoryIdx + 1) % speedHistory.length;
        if (speedHistoryCount < speedHistory.length) speedHistoryCount++;
    }

    private static double getAverageSpeed() {
        if (speedHistoryCount == 0) return 5.6;
        double sum = 0;
        for (int i = 0; i < speedHistoryCount; i++) sum += speedHistory[i];
        return sum / speedHistoryCount;
    }

    /** 沿路线折线到每个点的累计距离；仅在路线版本变化时重建一次。 */
    private static double[] routePrefixDistances(List<NavRouteData.RoutePoint> pts, long revision) {
        if (revision == routePrefixRevision && routePrefixDist.length == pts.size()) {
            return routePrefixDist;
        }
        double[] prefix = new double[pts.size()];
        for (int i = 1; i < pts.size(); i++) {
            prefix[i] = prefix[i - 1] + dist2d(pts.get(i - 1).x, pts.get(i - 1).z,
                pts.get(i).x, pts.get(i).z);
        }
        routePrefixDist = prefix;
        routePrefixRevision = revision;
        return prefix;
    }

    private static double getTraveledDist(double px, double pz) {
        List<NavRouteData.RoutePoint> pts = NavRouteData.getPoints();
        int passed = NavRouteData.getPassedIndex();
        if (pts.isEmpty() || passed >= pts.size()) return 0;
        // 数值与原先逐点累加完全一致，但不再每帧从第 0 点重新求和。
        double dist = routePrefixDistances(pts, NavRouteData.getRevision())[passed];
        dist += dist2d(pts.get(passed).x, pts.get(passed).z, px, pz);
        return dist;
    }

    private static double dist2d(double x1, double z1, double x2, double z2) {
        return Math.sqrt((x2 - x1) * (x2 - x1) + (z2 - z1) * (z2 - z1));
    }

    // ==================== 几何工具 ====================

    private static void bresenhamLine(PoseStack ps, int x0, int y0, int x1, int y1,
                                       int thickness, int color) {
        int dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
        int sx2 = x0 < x1 ? 1 : -1, sy2 = y0 < y1 ? 1 : -1;
        int err = dx + dy;
        int half = thickness / 2;
        while (true) {
            GuiComponent.fill(ps, x0 - half, y0 - half,
                x0 - half + thickness, y0 - half + thickness, color);
            if (x0 == x1 && y0 == y1) break;
            int e2 = 2 * err;
            if (e2 >= dy) { err += dy; x0 += sx2; }
            if (e2 <= dx) { err += dx; y0 += sy2; }
        }
    }

    private static void dashedLine(PoseStack ps, int x0, int y0, int x1, int y1,
                                    int thickness, int on, int off, int color) {
        int dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
        int sx2 = x0 < x1 ? 1 : -1, sy2 = y0 < y1 ? 1 : -1;
        int err = dx + dy;
        int step = 0;
        boolean draw = true;
        int half = thickness / 2;
        while (true) {
            if (draw) GuiComponent.fill(ps, x0 - half, y0 - half,
                x0 - half + thickness, y0 - half + thickness, color);
            step++;
            if (step >= (draw ? on : off)) { step = 0; draw = !draw; }
            if (x0 == x1 && y0 == y1) break;
            int e2 = 2 * err;
            if (e2 >= dy) { err += dy; x0 += sx2; }
            if (e2 <= dx) { err += dx; y0 += sy2; }
        }
    }

    private static void fillCircle(PoseStack ps, int cx, int cy, int r, int color) {
        int r2 = r * r;
        for (int dy = -r; dy <= r; dy++) {
            int dx = (int) Math.round(Math.sqrt(r2 - dy * dy));
            GuiComponent.fill(ps, cx - dx, cy + dy, cx + dx + 1, cy + dy + 1, color);
        }
    }

    private static double pointToSegmentDistSq(double px, double pz,
                                                double ax, double az, double bx, double bz) {
        double abx = bx - ax, abz = bz - az;
        double len2 = abx * abx + abz * abz;
        if (len2 < 0.0001) return (px - ax) * (px - ax) + (pz - az) * (pz - az);
        double t = ((px - ax) * abx + (pz - az) * abz) / len2;
        t = Math.max(0, Math.min(1, t));
        double cx = ax + t * abx, cz = az + t * abz;
        return (px - cx) * (px - cx) + (pz - cz) * (pz - cz);
    }
}
