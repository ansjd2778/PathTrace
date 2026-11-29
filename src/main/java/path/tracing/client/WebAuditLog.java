package path.tracing.client;

import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardOpenOption;
import java.util.ArrayDeque;
import java.util.Deque;

final class WebAuditLog {
    private static final Gson GSON = new Gson();
    private static final Path LOG_FILE = Paths.get("config", "path-tracing", "audit-log.jsonl")
        .toAbsolutePath().normalize();

    private WebAuditLog() {}

    static synchronized void record(String actor, String action, String target) {
        JsonObject entry = new JsonObject();
        entry.addProperty("time", System.currentTimeMillis());
        entry.addProperty("actor", clean(actor, "unknown"));
        entry.addProperty("action", clean(action, "操作"));
        entry.addProperty("target", clean(target, ""));
        try {
            Files.createDirectories(LOG_FILE.getParent());
            Files.writeString(LOG_FILE, GSON.toJson(entry) + System.lineSeparator(), StandardCharsets.UTF_8,
                StandardOpenOption.CREATE, StandardOpenOption.APPEND);
        } catch (IOException e) {
            path.tracing.PathTracing.LOGGER.warn("[Audit] 日志写入失败: {}", e.getMessage());
        }
    }

    static synchronized JsonArray recent(int limit) throws IOException {
        JsonArray result = new JsonArray();
        if (!Files.isRegularFile(LOG_FILE)) return result;
        Deque<JsonObject> recent = new ArrayDeque<>();
        for (String line : Files.readAllLines(LOG_FILE, StandardCharsets.UTF_8)) {
            try {
                recent.addLast(JsonParser.parseString(line).getAsJsonObject());
                if (recent.size() > limit) recent.removeFirst();
            } catch (Exception ignored) {}
        }
        while (!recent.isEmpty()) result.add(recent.removeLast());
        return result;
    }

    private static String clean(String value, String fallback) {
        String result = value == null ? fallback : value.trim();
        return result.length() > 160 ? result.substring(0, 160) : result;
    }
}
