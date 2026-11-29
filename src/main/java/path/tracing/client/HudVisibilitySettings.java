package path.tracing.client;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import path.tracing.PathTracing;

import java.io.IOException;
import java.io.Reader;
import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardCopyOption;

final class HudVisibilitySettings {
    private static final Gson GSON = new GsonBuilder().setPrettyPrinting().create();
    private static final Path FILE = Paths.get("config", "path-tracing", "hud-visibility.json")
        .toAbsolutePath().normalize();

    private static final class Data {
        boolean navHudVisible = true;
        boolean pointHudVisible = true;
    }

    private static Data data = new Data();

    private HudVisibilitySettings() {}

    static synchronized void initialize() {
        if (Files.isRegularFile(FILE)) {
            try (Reader reader = Files.newBufferedReader(FILE, StandardCharsets.UTF_8)) {
                Data loaded = GSON.fromJson(reader, Data.class);
                if (loaded != null) data = loaded;
            } catch (Exception e) {
                PathTracing.LOGGER.warn("[PathTracing] HUD 显示设置损坏，已恢复默认显示", e);
                data = new Data();
            }
        }
        NavHudRenderer.setVisible(data.navHudVisible);
        ScanMapHudRenderer.setVisible(data.pointHudVisible);
    }

    static synchronized void setNavHudVisible(boolean visible) {
        data.navHudVisible = visible;
        save();
    }

    static synchronized void setPointHudVisible(boolean visible) {
        data.pointHudVisible = visible;
        save();
    }

    private static void save() {
        try {
            Files.createDirectories(FILE.getParent());
            Path temp = FILE.resolveSibling(FILE.getFileName() + ".tmp");
            try (Writer writer = Files.newBufferedWriter(temp, StandardCharsets.UTF_8)) {
                GSON.toJson(data, writer);
            }
            try {
                Files.move(temp, FILE, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
            } catch (java.nio.file.AtomicMoveNotSupportedException e) {
                Files.move(temp, FILE, StandardCopyOption.REPLACE_EXISTING);
            }
        } catch (IOException e) {
            PathTracing.LOGGER.error("[PathTracing] 无法保存 HUD 显示设置", e);
        }
    }
}
