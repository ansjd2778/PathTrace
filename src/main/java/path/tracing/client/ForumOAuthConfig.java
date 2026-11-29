package path.tracing.client;

import com.google.gson.JsonObject;

import java.net.URI;

/** Server-only XenForo OAuth settings. Secrets are read at runtime and never sent to the browser. */
final class ForumOAuthConfig {
    static final String AUTHORIZATION_ENDPOINT = "https://www.docraft.cn/oauth2/authorize";
    static final String TOKEN_ENDPOINT = "https://www.docraft.cn/api/oauth2/token";
    static final String USER_ENDPOINT = "https://www.docraft.cn/api/me";

    private ForumOAuthConfig() {}

    static JsonObject publicConfig() {
        String publicBaseUrl = setting("PATHTRACING_PUBLIC_BASE_URL");
        String clientId = setting("PATHTRACING_XENFORO_CLIENT_ID");
        String loginUrl = setting("PATHTRACING_XENFORO_LOGIN_URL");
        boolean enabled = isPublicHttpsUrl(publicBaseUrl)
            && !clientId.isBlank()
            && !setting("PATHTRACING_XENFORO_CLIENT_SECRET").isBlank()
            && isPublicHttpsUrl(loginUrl);

        JsonObject result = new JsonObject();
        result.addProperty("ok", true);
        result.addProperty("provider", "xenforo");
        result.addProperty("forumBaseUrl", "https://www.docraft.cn/");
        result.addProperty("authorizationEndpoint", AUTHORIZATION_ENDPOINT);
        result.addProperty("enabled", enabled);
        if (enabled) {
            result.addProperty("loginUrl", loginUrl);
            result.addProperty("callbackUrl", callbackUrl(publicBaseUrl));
        }
        return result;
    }

    static String callbackUrl(String publicBaseUrl) {
        return publicBaseUrl.replaceAll("/+$", "") + "/api/auth/xenforo/callback";
    }

    private static boolean isPublicHttpsUrl(String value) {
        try {
            URI uri = URI.create(value);
            String host = uri.getHost();
            return "https".equalsIgnoreCase(uri.getScheme()) && host != null
                && !host.equalsIgnoreCase("localhost") && !host.startsWith("127.")
                && !host.equals("::1") && !host.startsWith("10.")
                && !host.startsWith("192.168.") && !host.matches("172\\.(1[6-9]|2\\d|3[01])\\..*");
        } catch (Exception ignored) {
            return false;
        }
    }

    private static String setting(String name) {
        String value = System.getenv(name);
        if (value == null || value.isBlank()) value = System.getProperty(name, "");
        return value.trim();
    }
}
