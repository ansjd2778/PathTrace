# XenForo OAuth 2.0 integration boundary

Local username/password accounts, registration, password changes, and administrator invitations have been
removed. Until XenForo is configured, the test-only `player001` bypass is the sole active entry. A XenForo login
must use `xenforo` and XenForo's immutable numeric `user_id` as `authProvider + authSubject`; `username` remains
display data and may change. Save ownership uses the same stable identity.

## Supported flow

Target XenForo 2.3.5 or newer and register this application under **Setup > OAuth2 clients**. Use the OAuth 2.0
authorization-code flow and PKCE. A Minecraft client or locally bundled browser application cannot keep a client
secret, so it must be registered as a public client. Do not treat XenForo OAuth as OpenID Connect: do not depend
on discovery, ID tokens, JWKS, or a standard `userinfo` endpoint.

For a forum installed at `https://forum.example/`, the relevant endpoints are:

- authorization: `https://forum.example/oauth2/authorize`
- token and refresh: `https://forum.example/api/oauth2/token`
- API root: `https://forum.example/api/`

Request only `user:read` for login. Call the API root with the bearer token, take the authenticated user ID from
XenForo's `XF-Request-User` response header, then request `/api/users/<id>/` for the current profile. Resolve it
into `authProvider=xenforo`, `authSubject=<user_id>`, and the current forum username. Authorization
(administrator or ordinary user) must be derived on the authoritative service from an explicit forum-group
mapping; it must never be accepted from the browser or client mod.

## Production boundary

The production callback, code exchange, refresh-token storage, role mapping, session issuance, and revocation
belong on the server described in `server-architecture.md`. Validate `state`, bind it to the initiating browser
session, require PKCE S256, allow only configured HTTPS forum and redirect origins, and never put access or refresh
tokens in browser storage, save files, logs, or the mod JAR. The local `player001` bypass and local registration
must be removed when XenForo becomes authoritative.

Configuration values to add at deployment time are the forum base URL, client ID, exact callback URL, requested
scopes, and forum-group-to-role mapping. A confidential deployment may additionally reference a client secret from
server secret storage, never from a committed configuration file.
