package path.tracing;

import com.mojang.brigadier.arguments.IntegerArgumentType;
import com.mojang.brigadier.arguments.StringArgumentType;
import net.fabricmc.api.EnvType;
import net.fabricmc.api.Environment;
import net.fabricmc.fabric.api.client.command.v1.ClientCommandManager;
import net.minecraft.client.Minecraft;
import net.minecraft.network.chat.TextComponent;
import path.tracing.client.ClientPathPointsManager;
import path.tracing.client.PathTracingWebServer;

import java.net.URI;

@Environment(EnvType.CLIENT)
public final class ModCommands {
    private static boolean clientRegistered;

    private ModCommands() {}

    public static synchronized void initClientCommands() {
        if (clientRegistered) return;
        clientRegistered = true;

        // REQ-024：客户端命令已全部删除（pathexport / pathimport / pathweb 及其子命令）。
        // Web 服务改为随游戏自动启动，不再提供手动开关命令。
    }

    private static int exportPath(String name) {
        ClientPathPointsManager.ExportResult result = ClientPathPointsManager.exportToJson(name);
        message(result.message);
        return result.success ? 1 : 0;
    }

    private static int importPath(String name) {
        ClientPathPointsManager.ExportResult result = ClientPathPointsManager.importFromJson(name);
        message(result.message);
        return result.success ? 1 : 0;
    }

    private static int webStart(int port) {
        boolean ok = PathTracingWebServer.start(port);
        message(ok ? "Web 服务已启动: " + baseUrl() : "Web 服务已在运行或启动失败: " + baseUrl());
        return ok ? 1 : 0;
    }

    private static int webStop() {
        boolean ok = PathTracingWebServer.stop();
        message(ok ? "Web 服务已停止" : "Web 服务未运行");
        return ok ? 1 : 0;
    }

    private static int webRestart(int port) {
        boolean ok = PathTracingWebServer.restart(port);
        message(ok ? "Web 服务已重启: " + baseUrl() : "Web 服务重启失败");
        return ok ? 1 : 0;
    }

    private static int webStatus() {
        message(PathTracingWebServer.isRunning() ? "Web 服务运行中: " + baseUrl() : "Web 服务未运行");
        return PathTracingWebServer.isRunning() ? 1 : 0;
    }

    private static int webOpen() {
        if (!PathTracingWebServer.isRunning()) PathTracingWebServer.start(8787);
        try {
            if (java.awt.Desktop.isDesktopSupported()) {
                java.awt.Desktop.getDesktop().browse(new URI(baseUrl() + "/path-editor.html"));
                java.awt.Desktop.getDesktop().browse(new URI(baseUrl() + "/map-navigation.html"));
                message("已打开路径编辑器和导航页");
                return 1;
            }
        } catch (Exception e) {
            PathTracing.LOGGER.warn("[PathTracing] 打开浏览器失败", e);
        }
        message("无法自动打开浏览器，请访问 " + baseUrl());
        return 0;
    }

    private static String baseUrl() {
        return "http://127.0.0.1:" + PathTracingWebServer.getCurrentPort();
    }

    private static void message(String text) {
        Minecraft client = Minecraft.getInstance();
        if (client.player != null) client.player.displayClientMessage(new TextComponent(text), false);
    }
}
