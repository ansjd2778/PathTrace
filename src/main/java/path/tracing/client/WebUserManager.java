package path.tracing.client;

import com.sun.net.httpserver.HttpExchange;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

final class WebUserManager {
    static final String AUTH_COOKIE = "PathTracingAuth";
    static final String FORUM_PROVIDER = "xenforo";
    static final String DEBUG_PROVIDER = "debug";
    private static final long SESSION_MILLIS = 7L * 24 * 60 * 60 * 1000;
    private static final Map<String, Session> SESSIONS = new HashMap<>();

    static final class User {
        final String provider;
        final String subject;
        final String username;
        final boolean admin;

        User(String provider, String subject, String username, boolean admin) {
            this.provider = provider;
            this.subject = subject;
            this.username = username;
            this.admin = admin;
        }

        String identityKey() {
            return provider + ":" + subject;
        }
    }

    private static final class Session {
        final User user;
        final long expiresAt;

        Session(User user, long expiresAt) {
            this.user = user;
            this.expiresAt = expiresAt;
        }
    }

    private WebUserManager() {}

    static synchronized User currentUser(HttpExchange exchange) {
        String token = cookie(exchange, AUTH_COOKIE);
        if (token == null) return null;
        Session session = SESSIONS.get(token);
        if (session == null || session.expiresAt < System.currentTimeMillis()) {
            SESSIONS.remove(token);
            return null;
        }
        return session.user;
    }

    static synchronized User skipForTesting(HttpExchange exchange) {
        User user = new User(DEBUG_PROVIDER, "player001", "player001", true);
        createSession(user, exchange);
        return user;
    }

    static synchronized User createForumSession(String userId, String username, boolean admin,
                                                 HttpExchange exchange) {
        if (userId == null || userId.isBlank() || username == null || username.isBlank()) {
            throw new IllegalArgumentException("论坛用户身份不完整");
        }
        User user = new User(FORUM_PROVIDER, userId, username, admin);
        createSession(user, exchange);
        return user;
    }

    static synchronized void logout(HttpExchange exchange) {
        String token = cookie(exchange, AUTH_COOKIE);
        if (token != null) SESSIONS.remove(token);
        exchange.getResponseHeaders().add("Set-Cookie",
            AUTH_COOKIE + "=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0");
    }

    private static void createSession(User user, HttpExchange exchange) {
        String token = UUID.randomUUID().toString() + UUID.randomUUID();
        SESSIONS.put(token, new Session(user, System.currentTimeMillis() + SESSION_MILLIS));
        exchange.getResponseHeaders().add("Set-Cookie", AUTH_COOKIE + "=" + token
            + "; Path=/; HttpOnly; SameSite=Strict; Max-Age=" + (SESSION_MILLIS / 1000));
    }

    private static String cookie(HttpExchange exchange, String name) {
        List<String> headers = exchange.getRequestHeaders().get("Cookie");
        if (headers == null) return null;
        for (String header : headers) for (String part : header.split(";")) {
            String trimmed = part.trim();
            if (trimmed.startsWith(name + "=")) return trimmed.substring(name.length() + 1);
        }
        return null;
    }
}
