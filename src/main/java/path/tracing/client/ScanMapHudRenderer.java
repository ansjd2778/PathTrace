package path.tracing.client;

import com.mojang.blaze3d.platform.GlStateManager;
import com.mojang.blaze3d.systems.RenderSystem;
import com.mojang.blaze3d.vertex.BufferBuilder;
import com.mojang.blaze3d.vertex.DefaultVertexFormat;
import com.mojang.blaze3d.vertex.PoseStack;
import com.mojang.blaze3d.vertex.Tesselator;
import com.mojang.blaze3d.vertex.VertexFormat;
import net.fabricmc.api.EnvType;
import net.fabricmc.api.Environment;
import net.fabricmc.fabric.api.client.rendering.v1.HudRenderCallback;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.GuiComponent;
import net.minecraft.client.renderer.GameRenderer;
import net.minecraft.core.BlockPos;
import net.minecraft.network.chat.TextComponent;
import net.minecraft.world.entity.player.Player;
import net.minecraft.world.item.ItemStack;
import path.tracing.ModItems;
import path.tracing.topology.TopologyScanManager;
import path.tracing.PathTracing;
import path.tracing.scan.ScanData;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** 右侧路径点查看 HUD（纯点查看，导航模式已移除，由网页 demo 承担地图渲染） */
@Environment(EnvType.CLIENT)
public class ScanMapHudRenderer {

    private static final int MAP_SIZE = 112;
    private static final int MAP_PADDING = 6;
    private static final int BG_COLOR = 0xE8121212;
    private static final int BORDER_OUTER = 0xFFE8C87A;
    private static final int BORDER_INNER = 0xFF4B4B4B;
    private static final int MAP_BG = 0xFF242424;
    private static final int GRID_COLOR = 0x1AFFFFFF;
    private static final int PLAYER_COLOR = 0xFFFF3C3C;
    private static final int POINT_COLOR = 0xFF68FF68;
    private static final int POINT_LAST_COLOR = 0xFFFFCC33;
    private static final int LINE_COLOR = 0xFF6FD2FF;
    private static final int TITLE_COLOR = 0xFF6FD2FF;
    private static final int STATUS_COLOR = 0xFFE6E6E6;

    private static volatile boolean visible = true;
    private static volatile boolean chunkGridMode = false;
    private static volatile String gridScanId = null;
    private static final int GRID_GREEN = 0xFF3DDC84;      // 已完成
    private static final int GRID_PENDING = 0xFFE0A44A;    // 已加载、待扫描
    private static final int GRID_UNLOADED = 0xFFB23B3B;   // 未加载（需要靠近）
    private static final int GRID_LINE = 0x66FFFFFF;       // 格线
    private static final int GRID_FRAME = 0xFFE8C87A;      // 拓扑范围外框
    private static final int GRID_OUTSIDE = 0xFF08080A;

    /** 切到区块网格模式（拓扑扫描因区块缺失暂停时调用）。 */
    public static void showChunkGrid(String scanId) { gridScanId = scanId; chunkGridMode = true; }

    /** 回到普通点视图。 */
    public static void hideChunkGrid() { chunkGridMode = false; gridScanId = null; }

    private static final long ERROR_LOG_INTERVAL_MS = 5000L;
    private static long lastErrorLogAt;

    static void setVisible(boolean value) { visible = value; }

    public static void toggle() {
        visible = !visible;
        HudVisibilitySettings.setPointHudVisible(visible);
    }

    public static void init() {
        HudRenderCallback.EVENT.register((poseStack, tickDelta) -> {
            Minecraft client = Minecraft.getInstance();
            if (client.player == null || client.options.hideGui) return;
            // 与导航 HUD 对齐：渲染异常不得逃进 Fabric 事件分发导致崩溃。
            // 限频记录，避免持续出错时每帧刷日志反而加重卡顿。
            try {
                renderPointViewPanel(poseStack, client);
            } catch (Exception e) {
                long now = System.currentTimeMillis();
                if (now - lastErrorLogAt > ERROR_LOG_INTERVAL_MS) {
                    lastErrorLogAt = now;
                    PathTracing.LOGGER.error("[PointHud] 渲染异常", e);
                }
            }
        });
    }

    // ==================== 渲染 ====================

    private static void renderPointViewPanel(PoseStack poseStack, Minecraft client) {
        if (!visible) return;
        int lineH = client.font.lineHeight;
        int statusH = lineH + 4;
        int panelW = MAP_SIZE + MAP_PADDING * 2;
        int panelH = statusH + MAP_SIZE + MAP_PADDING * 2 + lineH + 2;
        int screenW = client.getWindow().getGuiScaledWidth();
        int panelX = screenW - panelW - 12;
        int panelY = 6;

        GuiComponent.fill(poseStack, panelX - 2, panelY - 2,
            panelX + panelW + 2, panelY + panelH + 2, BORDER_OUTER);
        GuiComponent.fill(poseStack, panelX, panelY,
            panelX + panelW, panelY + panelH, BG_COLOR);

        // 上方状态文字
        String status = ClientPathPointsManager.getLastStatus();
        String webStatus = PathTracingWebServer.getStatus();
        String topStatus = null;
        if (!status.isEmpty()) topStatus = status;
        else if (!webStatus.isEmpty()) topStatus = webStatus;
        if (topStatus != null) {
            if (topStatus.length() > 28) topStatus = topStatus.substring(0, 28) + "...";
            client.font.drawShadow(poseStack, new TextComponent(topStatus),
                panelX + MAP_PADDING, panelY + 2, 0xFFA9DC6A);
        }

        int mapX = panelX + MAP_PADDING;
        int mapY = panelY + statusH + MAP_PADDING;
        GuiComponent.fill(poseStack, mapX - 1, mapY - 1,
            mapX + MAP_SIZE + 1, mapY + MAP_SIZE + 1, BORDER_INNER);
        GuiComponent.fill(poseStack, mapX, mapY,
            mapX + MAP_SIZE, mapY + MAP_SIZE, MAP_BG);

        // 拓扑扫描因区块未加载而等待时，自动切换到区块网格模式
        String pendingTopoId = TopologyScanManager.activeScanId();
        if (pendingTopoId != null) {
            gridScanId = pendingTopoId;
            chunkGridMode = true;
        } else if (chunkGridMode) {
            chunkGridMode = false;
            gridScanId = null;
        }

        // 区块网格模式：替换小地图内容
        if (chunkGridMode && gridScanId != null) {
            if (drawChunkGrid(poseStack, mapX, mapY, client)) {
                return;
            }
            chunkGridMode = false;
        }

        Player player = client.player;
        double px = player.getX();
        double pz = player.getZ();

        List<BlockPos> points = ClientPathPointsManager.getAllPoints();
        Bounds bounds = computeBounds(points, px, pz);
        drawGrid(poseStack, mapX, mapY, bounds);
        drawPathLines(poseStack, mapX, mapY, points, bounds);
        drawPoints(poseStack, mapX, mapY, points, bounds, px, pz);
        drawPlayer(poseStack, mapX, mapY, bounds, px, pz, player.getYRot());

        // 下方标题
        int titleY = mapY + MAP_SIZE + 2;
        String roadNameRaw = ClientPathPointsManager.getCurrentRoadName();
        String roadName = "";
        if (roadNameRaw != null && !roadNameRaw.isBlank()) {
            roadName = roadNameRaw.split("\\|")[0].trim();
            if (roadName.length() > 12) roadName = roadName.substring(0, 12) + "...";
        }
        String title = roadName.isEmpty()
            ? String.format("%d 点", points.size())
            : String.format("%s | %d点", roadName, points.size());
        client.font.drawShadow(poseStack, new TextComponent(title),
            panelX + MAP_PADDING, titleY, TITLE_COLOR);

        if (!points.isEmpty()) {
            BlockPos last = points.get(points.size() - 1);
            String endStr = String.format("(%d,%d)", last.getX(), last.getZ());
            int sw = client.font.width(endStr);
            client.font.drawShadow(poseStack, new TextComponent(endStr),
                panelX + panelW - MAP_PADDING - sw, titleY, STATUS_COLOR);
        }
    }

    // ==================== 通用绘制 ====================

    private static Bounds computeBounds(List<BlockPos> points, double px, double pz) {
        if (points.isEmpty()) {
            double half = 40.0;
            return new Bounds(px - half, px + half, pz - half, pz + half);
        }
        double minX = Double.POSITIVE_INFINITY, maxX = Double.NEGATIVE_INFINITY;
        double minZ = Double.POSITIVE_INFINITY, maxZ = Double.NEGATIVE_INFINITY;
        for (BlockPos p : points) {
            if (p.getX() < minX) minX = p.getX();
            if (p.getX() > maxX) maxX = p.getX();
            if (p.getZ() < minZ) minZ = p.getZ();
            if (p.getZ() > maxZ) maxZ = p.getZ();
        }
        minX = Math.min(minX, px); maxX = Math.max(maxX, px);
        minZ = Math.min(minZ, pz); maxZ = Math.max(maxZ, pz);
        double pad = Math.max(5.0, Math.max(maxX - minX, maxZ - minZ) * 0.15);
        minX -= pad; maxX += pad; minZ -= pad; maxZ += pad;
        double spanX = maxX - minX;
        double spanZ = maxZ - minZ;
        if (spanX < 20) { double c = (minX + maxX) * 0.5; minX = c - 10; maxX = c + 10; }
        if (spanZ < 20) { double c = (minZ + maxZ) * 0.5; minZ = c - 10; maxZ = c + 10; }
        double span = Math.max(maxX - minX, maxZ - minZ);
        double cx = (minX + maxX) * 0.5;
        double cz = (minZ + maxZ) * 0.5;
        return new Bounds(cx - span * 0.5, cx + span * 0.5, cz - span * 0.5, cz + span * 0.5);
    }

    private static int wx2sx(double wx, Bounds b) {
        return (int) Math.round((wx - b.minX) / (b.maxX - b.minX) * MAP_SIZE);
    }

    private static int wz2sz(double wz, Bounds b) {
        return (int) Math.round((wz - b.minZ) / (b.maxZ - b.minZ) * MAP_SIZE);
    }

    /**
     * 在固定的 112x112 边框内画区块网格：绿=拓扑已完成、默认底色=未加载、黑=范围外。
     * 边框与面板尺寸完全不变，只有内部格子按 max(cols,rows) 等比缩放并居中。
     */
    private static int pendingCount(TopologyScanManager.ChunkGrid g) {
        int n = 0;
        for (int s : g.states) if (s == TopologyScanManager.CHUNK_WAITING) n++;
        return n;
    }

    private static int unloadedCount(TopologyScanManager.ChunkGrid g) {
        int n = 0;
        for (int s : g.states) if (s == TopologyScanManager.CHUNK_UNLOADED) n++;
        return n;
    }

    private static boolean drawChunkGrid(PoseStack poseStack, int mapX, int mapY, Minecraft client) {
        TopologyScanManager.ChunkGrid grid = TopologyScanManager.chunkGrid(gridScanId);
        if (grid == null) return false;
        int cell = Math.max(1, MAP_SIZE / Math.max(grid.cols, grid.rows));
        int gridW = cell * grid.cols;
        int gridH = cell * grid.rows;
        int offX = mapX + (MAP_SIZE - gridW) / 2;
        int offY = mapY + (MAP_SIZE - gridH) / 2;
        GuiComponent.fill(poseStack, mapX, mapY, mapX + MAP_SIZE, mapY + MAP_SIZE, GRID_OUTSIDE);
        // 行内同色合并（run-length）：把一行中连续同色的格子合并成一次绘制，
        // 避免每帧上千次 GUI 提交导致帧率骤降。
        for (int r = 0; r < grid.rows; r++) {
            int c = 0;
            while (c < grid.cols) {
                int st = grid.states[r * grid.cols + c];
                int end = c;
                while (end + 1 < grid.cols && grid.states[r * grid.cols + end + 1] == st) end++;
                int color;
                if (st == TopologyScanManager.CHUNK_GREEN) color = GRID_GREEN;
                else if (st == TopologyScanManager.CHUNK_UNLOADED) color = GRID_UNLOADED;
                else if (st == TopologyScanManager.CHUNK_WAITING) color = GRID_PENDING;
                else color = GRID_OUTSIDE;
                int x0 = offX + c * cell;
                int x1 = offX + (end + 1) * cell;
                int y0 = offY + r * cell;
                int inset = cell > 3 ? 1 : 0;
                GuiComponent.fill(poseStack, x0 + inset, y0 + inset,
                    x1 - inset, y0 + cell - inset, color);
                c = end + 1;
            }
        }
        // 玩家所在区块：亮黄高亮（帮助判断该往哪走）
        if (client.player != null) {
            int pcx = ((int) Math.floor(client.player.getX())) >> 4;
            int pcz = ((int) Math.floor(client.player.getZ())) >> 4;
            int pr = pcz - grid.minCZ;
            int pc = pcx - grid.minCX;
            if (pr >= 0 && pr < grid.rows && pc >= 0 && pc < grid.cols) {
                int px0 = offX + pc * cell;
                int py0 = offY + pr * cell;
                GuiComponent.fill(poseStack, px0, py0, px0 + cell, py0 + cell, 0xFFFFE14A);
                GuiComponent.fill(poseStack, px0 + 1, py0 + 1, px0 + cell - 1, py0 + cell - 1, 0xFFFF6A00);
            }
        }
        // 拓扑范围外框（让"参与范围的区块"与"背景"清楚分开）
        GuiComponent.fill(poseStack, offX - 1, offY - 1, offX + gridW + 1, offY, GRID_FRAME);
        GuiComponent.fill(poseStack, offX - 1, offY + gridH, offX + gridW + 1, offY + gridH + 1, GRID_FRAME);
        GuiComponent.fill(poseStack, offX - 1, offY, offX, offY + gridH, GRID_FRAME);
        GuiComponent.fill(poseStack, offX + gridW, offY, offX + gridW + 1, offY + gridH, GRID_FRAME);
        String tip = "绿" + grid.green + " 橙" + grid.pending + " 红" + grid.unloaded + " 共" + grid.total;
        String stat = TopologyScanManager.progressText(gridScanId);
        if (!stat.isEmpty()) {
            client.font.drawShadow(poseStack, new TextComponent(stat),
                mapX, mapY + MAP_SIZE + 2 + client.font.lineHeight, 0xFF9A6A00);
        }
        String note = TopologyScanManager.currentNotice();
        if (!note.isEmpty()) {
            String shown = note.length() > 26 ? note.substring(0, 26) + "..." : note;
            client.font.drawShadow(poseStack, new TextComponent(shown),
                mapX, mapY + MAP_SIZE + 2 + client.font.lineHeight * 2, 0xFFE8C87A);
        }
        client.font.drawShadow(poseStack, new TextComponent(tip),
            mapX, mapY + MAP_SIZE + 2, STATUS_COLOR);
        return true;
    }
    private static void drawGrid(PoseStack poseStack, int mapX, int mapY, Bounds b) {
        double stepW = 16.0;
        double span = b.maxX - b.minX;
        if (span <= 0) return;
        int stepPx = (int) Math.max(1, Math.round(stepW / span * MAP_SIZE));
        if (stepPx < 8) return;
        for (int x = 0; x <= MAP_SIZE; x += stepPx)
            GuiComponent.fill(poseStack, mapX + x, mapY, mapX + x + 1, mapY + MAP_SIZE, GRID_COLOR);
        for (int y = 0; y <= MAP_SIZE; y += stepPx)
            GuiComponent.fill(poseStack, mapX, mapY + y, mapX + MAP_SIZE, mapY + y + 1, GRID_COLOR);
    }

    private static void drawPlayer(PoseStack poseStack, int mapX, int mapY, Bounds b,
                                   double px, double pz, float yaw) {
        int cx = mapX + wx2sx(px, b);
        int cy = mapY + wz2sz(pz, b);
        float rad = (float) Math.toRadians(yaw + 90.0f);
        float dx = (float) Math.cos(rad) * 6.0f;
        float dz = (float) Math.sin(rad) * 6.0f;
        GuiComponent.fill(poseStack, cx - 3, cy - 3, cx + 4, cy + 4, 0xFF000000);
        GuiComponent.fill(poseStack, cx - 2, cy - 2, cx + 3, cy + 3, PLAYER_COLOR);
        int tx = cx + Math.round(dx);
        int ty = cy + Math.round(dz);
        GuiComponent.fill(poseStack, tx - 1, ty - 1, tx + 2, ty + 2, PLAYER_COLOR);
    }

    private static void drawPathLines(PoseStack poseStack, int mapX, int mapY,
                                      List<BlockPos> points, Bounds b) {
        if (points.size() < 2) return;
        Tesselator t = Tesselator.getInstance();
        BufferBuilder buf = t.getBuilder();
        RenderSystem.setShader(GameRenderer::getPositionColorShader);
        RenderSystem.enableBlend();
        RenderSystem.disableTexture();
        RenderSystem.blendFuncSeparate(GlStateManager.SourceFactor.SRC_ALPHA,
            GlStateManager.DestFactor.ONE_MINUS_SRC_ALPHA,
            GlStateManager.SourceFactor.ONE, GlStateManager.DestFactor.ZERO);
        buf.begin(VertexFormat.Mode.TRIANGLE_STRIP, DefaultVertexFormat.POSITION_COLOR);
        var mat = poseStack.last().pose();
        float a = 0.95f;
        float r = ((LINE_COLOR >> 16) & 0xFF) / 255.0f;
        float g = ((LINE_COLOR >> 8) & 0xFF) / 255.0f;
        float bl = (LINE_COLOR & 0xFF) / 255.0f;
        float hw = 1.2f;
        for (int i = 0; i < points.size() - 1; i++) {
            BlockPos p1 = points.get(i);
            BlockPos p2 = points.get(i + 1);
            float x1 = mapX + wx2sx(p1.getX(), b);
            float z1 = mapY + wz2sz(p1.getZ(), b);
            float x2 = mapX + wx2sx(p2.getX(), b);
            float z2 = mapY + wz2sz(p2.getZ(), b);
            float dx = x2 - x1, dz = z2 - z1;
            float len = (float) Math.sqrt(dx * dx + dz * dz);
            if (len < 0.001f) continue;
            float nx = -dz / len * hw;
            float nz = dx / len * hw;
            buf.vertex(mat, x1 + nx, z1 + nz, 0).color(r, g, bl, a).endVertex();
            buf.vertex(mat, x1 - nx, z1 - nz, 0).color(r, g, bl, a).endVertex();
            buf.vertex(mat, x2 + nx, z2 + nz, 0).color(r, g, bl, a).endVertex();
            buf.vertex(mat, x2 - nx, z2 - nz, 0).color(r, g, bl, a).endVertex();
        }
        t.end();
        RenderSystem.enableTexture();
        RenderSystem.disableBlend();
    }

    /** 最多绘制距离玩家最近的 64 个点（REQ-003）；网格与玩家三角始终绘制。 */
    private static final int MAX_MAP_POINTS = 64;

    private static void drawPoints(PoseStack poseStack, int mapX, int mapY,
                                   List<BlockPos> points, Bounds b, double px, double pz) {
        int n = points.size();
        if (n == 0) return;
        int[] order;
        if (n > MAX_MAP_POINTS) {
            Integer[] idx = new Integer[n];
            for (int i = 0; i < n; i++) idx[i] = i;
            java.util.Arrays.sort(idx, (u, v) -> Double.compare(
                dist2(points.get(u), px, pz), dist2(points.get(v), px, pz)));
            order = new int[MAX_MAP_POINTS];
            for (int i = 0; i < MAX_MAP_POINTS; i++) order[i] = idx[i];
        } else {
            order = new int[n];
            for (int i = 0; i < n; i++) order[i] = i;
        }
        for (int k = 0; k < order.length; k++) {
            int i = order[k];
            BlockPos p = points.get(i);
            int sx = mapX + wx2sx(p.getX(), b);
            int sy = mapY + wz2sz(p.getZ(), b);
            int color = (i == n - 1) ? POINT_LAST_COLOR : POINT_COLOR;
            GuiComponent.fill(poseStack, sx - 3, sy - 3, sx + 4, sy + 4, 0xFF000000);
            GuiComponent.fill(poseStack, sx - 2, sy - 2, sx + 3, sy + 3, color);
            String label = String.valueOf(i + 1);
            Minecraft.getInstance().font.drawShadow(poseStack, new TextComponent(label),
                sx + 4, sy - 4, color);
        }
    }

    private static double dist2(BlockPos p, double px, double pz) {
        double dx = p.getX() - px;
        double dz = p.getZ() - pz;
        return dx * dx + dz * dz;
    }

    private static class Bounds {
        final double minX, maxX, minZ, maxZ;
        Bounds(double minX, double maxX, double minZ, double maxZ) {
            this.minX = minX; this.maxX = maxX; this.minZ = minZ; this.maxZ = maxZ;
        }
    }
}
