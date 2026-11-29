package path.tracing.client;

import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.api.EnvType;
import net.fabricmc.api.Environment;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;

@Environment(EnvType.CLIENT)
public class PathTracingClient implements ClientModInitializer {

    private static volatile boolean webAutoStartDone = false;

    @Override
    public void onInitializeClient() {
        path.tracing.ModCommands.initClientCommands();
        ModKeyBindings.init();
        ClientScanDataManager.init();
        HudVisibilitySettings.initialize();
        MtrDataReader.init();
        MtrNavigationData.init();
        NavHudRenderer.init();
        ScanMapHudRenderer.init();
        RoadDataLoader.preload();
        ClientTickEvents.END_CLIENT_TICK.register(TollBoothTracker::tick);
        ClientTickEvents.END_CLIENT_TICK.register(client -> {
            if (webAutoStartDone) return;
            if (client.player == null) return;
            webAutoStartDone = true;
            DetachedMode.init();
            PathTracingWebServer.start(DetachedMode.EDITOR_PORT);
            // 桥接只绑回环，页面由编辑器提供；绑定码在 HUD 兜底展示（REQ-228）
            DetachedMode.startBridge();
            // 同步器：启动后立即 fetch 一次版本标识，此后每 5 分钟 download 一次存档（REQ-201）
            SaveSync.start();
        });
    }
}
