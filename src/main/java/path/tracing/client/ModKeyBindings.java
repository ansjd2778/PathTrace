package path.tracing.client;

import com.mojang.blaze3d.platform.InputConstants;
import net.fabricmc.api.EnvType;
import net.fabricmc.api.Environment;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.fabricmc.fabric.api.client.keybinding.v1.KeyBindingHelper;
import net.minecraft.client.KeyMapping;
import net.minecraft.core.BlockPos;
import net.minecraft.network.chat.TextComponent;
import net.minecraft.world.item.ItemStack;
import org.lwjgl.glfw.GLFW;
import path.tracing.ModItems;

@Environment(EnvType.CLIENT)
public class ModKeyBindings {

    public static KeyMapping undoPointKey;
    public static KeyMapping clearPointsKey;
    public static KeyMapping toggleNavHudKey;
    public static KeyMapping togglePointHudKey;
    public static KeyMapping zoomInKey;
    public static KeyMapping zoomOutKey;
    public static KeyMapping quickScanKey;
    public static KeyMapping toggleNavDisplayModeKey;

    private static long lastRightClickTime = 0;
    private static final long RIGHT_CLICK_COOLDOWN_MS = 220;
    private static boolean lastRightKeyDown = false;
    private static boolean altWasDown = false;
    private static boolean lastF6CtrlDown = false;
    private static boolean lastF9Down = false;
    private static long lastScanKeyTime = 0;
    private static long lastScaleTime = 0;
    private static final long SCALE_COOLDOWN_MS = 200;

    public static void init() {
        undoPointKey = KeyBindingHelper.registerKeyBinding(new KeyMapping(
            "key.path-tracing.undo_point",
            InputConstants.Type.KEYSYM,
            GLFW.GLFW_KEY_R,
            "category.path-tracing.general"
        ));
        clearPointsKey = KeyBindingHelper.registerKeyBinding(new KeyMapping(
            "key.path-tracing.clear_points",
            InputConstants.Type.KEYSYM,
            GLFW.GLFW_KEY_F9,
            "category.path-tracing.general"
        ));
        toggleNavHudKey = KeyBindingHelper.registerKeyBinding(new KeyMapping(
            "key.path-tracing.toggle_nav_hud",
            InputConstants.Type.KEYSYM,
            GLFW.GLFW_KEY_F7,
            "category.path-tracing.general"
        ));
        togglePointHudKey = KeyBindingHelper.registerKeyBinding(new KeyMapping(
            "key.path-tracing.toggle_point_hud",
            InputConstants.Type.KEYSYM,
            GLFW.GLFW_KEY_F8,
            "category.path-tracing.general"
        ));
        zoomInKey = KeyBindingHelper.registerKeyBinding(new KeyMapping(
            "key.path-tracing.zoom_in",
            InputConstants.Type.KEYSYM,
            GLFW.GLFW_KEY_KP_ADD,
            "category.path-tracing.general"
        ));
        zoomOutKey = KeyBindingHelper.registerKeyBinding(new KeyMapping(
            "key.path-tracing.zoom_out",
            InputConstants.Type.KEYSYM,
            GLFW.GLFW_KEY_KP_SUBTRACT,
            "category.path-tracing.general"
        ));
        quickScanKey = KeyBindingHelper.registerKeyBinding(new KeyMapping(
            "key.path-tracing.quick_scan",
            InputConstants.Type.KEYSYM,
            GLFW.GLFW_KEY_F6,
            "category.path-tracing.general"
        ));
        toggleNavDisplayModeKey = KeyBindingHelper.registerKeyBinding(new KeyMapping(
            "key.path-tracing.toggle_nav_display_mode",
            InputConstants.Type.KEYSYM,
            GLFW.GLFW_KEY_GRAVE_ACCENT,
            "category.path-tracing.general"
        ));

        ClientTickEvents.END_CLIENT_TICK.register(client -> {
            if (client.player == null || client.screen != null) {
                return;
            }

            long now = System.currentTimeMillis();

            if (undoPointKey.consumeClick()) {
                ClientPathPointsManager.undoLast();
            }
            if (toggleNavHudKey.consumeClick()) {
                NavHudRenderer.toggle();
            }
            if (togglePointHudKey.consumeClick()) {
                ScanMapHudRenderer.toggle();
            }
            if (toggleNavDisplayModeKey.consumeClick()) {
                NavHudRenderer.toggleDisplayMode();
            }

            // 导航状态下，按左/右 Alt 退出导航
            long window = client.getWindow().getWindow();
            boolean altDown = GLFW.glfwGetKey(window, GLFW.GLFW_KEY_LEFT_ALT) == GLFW.GLFW_PRESS
                || GLFW.glfwGetKey(window, GLFW.GLFW_KEY_RIGHT_ALT) == GLFW.GLFW_PRESS;
            if (altDown && !altWasDown && (NavRouteData.isActive() || MtrNavigationData.isActive())) {
                NavRouteData.clear();
                MtrNavigationData.clear();
                if (client.player != null) {
                    client.player.displayClientMessage(
                        new TextComponent("§e[导航] 已退出导航"), true);
                }
            }
            altWasDown = altDown;

            // Ctrl+F6 快速扫描（无需手持扫描器，纯客户端可用）
            boolean ctrlDown = GLFW.glfwGetKey(window, GLFW.GLFW_KEY_LEFT_CONTROL) == GLFW.GLFW_PRESS
                || GLFW.glfwGetKey(window, GLFW.GLFW_KEY_RIGHT_CONTROL) == GLFW.GLFW_PRESS;
            boolean f6Down = GLFW.glfwGetKey(window, GLFW.GLFW_KEY_F6) == GLFW.GLFW_PRESS;
            boolean f6Ctrl = f6Down && ctrlDown;
            if (f6Ctrl && !lastF6CtrlDown && now - lastScanKeyTime >= RIGHT_CLICK_COOLDOWN_MS) {
                lastScanKeyTime = now;
                doAddPoint(client);
            }
            lastF6CtrlDown = f6Ctrl;

            // F9 清空全部路径点（GLFW 原始轮询，不被 KeyMapping 系统拦截）
            boolean f9Down = GLFW.glfwGetKey(window, GLFW.GLFW_KEY_F9) == GLFW.GLFW_PRESS;
            if (f9Down && !lastF9Down) {
                ClientPathPointsManager.clearAll();
            }
            lastF9Down = f9Down;

            // 小键盘 +/- 调整地图比例尺
            if (now - lastScaleTime >= SCALE_COOLDOWN_MS) {
                if (zoomInKey.consumeClick()) {
                    NavHudRenderer.zoomIn();
                    lastScaleTime = now;
                } else if (zoomOutKey.consumeClick()) {
                    NavHudRenderer.zoomOut();
                    lastScaleTime = now;
                }
            }

            if (isHoldingPointTool(client.player.getMainHandItem())
                || isHoldingPointTool(client.player.getOffhandItem())) {
                boolean rightNow = client.options.keyUse.isDown();
                if (rightNow && !lastRightKeyDown
                    && now - lastRightClickTime >= RIGHT_CLICK_COOLDOWN_MS) {
                    lastRightClickTime = now;
                    doAddPoint(client);
                }
                lastRightKeyDown = rightNow;
            } else {
                lastRightKeyDown = false;
            }
        });
    }

    private static void doAddPoint(net.minecraft.client.Minecraft client) {
        BlockPos pos = client.player.blockPosition();
        if (client.crosshairPickEntity == null && client.hitResult != null
            && client.hitResult.getType() == net.minecraft.world.phys.HitResult.Type.BLOCK) {
            if (client.hitResult instanceof net.minecraft.world.phys.BlockHitResult br) {
                net.minecraft.core.Direction face = br.getDirection();
                pos = br.getBlockPos();
                if (face != null && face.getStepY() != 0) {
                    pos = pos.relative(face);
                } else if (face != null) {
                    pos = pos.relative(net.minecraft.core.Direction.UP);
                }
            }
        }
        ClientPathPointsManager.addPoint(pos);
    }

    private static boolean isHoldingPathPen(ItemStack stack) {
        return stack != null && stack.getItem() == ModItems.PATH_POINT_PEN;
    }

    private static boolean isHoldingPointTool(ItemStack stack) {
        if (stack == null) return false;
        return stack.getItem() == ModItems.PATH_POINT_PEN
            || stack.getItem() == ModItems.SCANNER;
    }
}
