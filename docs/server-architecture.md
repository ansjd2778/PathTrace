# Production server architecture

## Current development mode

The current build is a local debugging implementation:

- the web server binds to `127.0.0.1`;
- the editor pages are bundled in the mod;
- accounts, invitations and save submissions are stored under the local `config/path-tracing` directory.

This mode must not be presented as production security or production persistence.

## Production authority

For a deployed multiplayer version, the dedicated or integrated game server is authoritative:

- accounts, invitations, sessions, drafts, submissions, approvals and published maps are stored on the server;
- the editor and navigation web assets are hosted by the server deployment;
- clients receive only data permitted by the authenticated server-side user and world;
- the client mod must never decide its own role, approval state or ownership;
- all mutations are re-authorized by the server and scoped to a stable server/world identity;
- the public navigation endpoint returns only administrator-approved versions.

Local client files may be caches only. They must not become an authority and must be safe to delete.

## Runtime identity

Do not infer the runtime role from `127.0.0.1`, a missing multiplayer address, or whether the client
has a local player. Use the actual Minecraft runtime/server lifecycle:

- **dedicated server:** server authority, persistent server storage and server-hosted web service;
- **remote multiplayer client:** client only; connect to the configured server service and do not open an authoritative local store;
- **single-player integrated server:** the integrated server is authority and owns the world's data;
- **LAN-open integrated server:** remains the same integrated-server authority after opening to LAN; joining peers are remote clients.

Opening a single-player world to LAN must not create a second authority, change the world identity,
move storage to a client directory, reset accounts, or make the host behave like a remote client.
Detection must follow server start/stop and LAN publication lifecycle events, not hostname heuristics.

## Required production migration

Before removing development mode:

1. Move the current local user and save repositories behind server-side repository interfaces.
2. Give every server and world a stable identity and include it in every authorization check.
3. Replace in-memory login sessions with persistent, expiring, revocable server sessions.
4. Serve editor assets and APIs from the same configured server origin, with TLS outside the local test environment.
5. Add integration tests for dedicated server, remote client, single player, and single player opened to LAN.
6. Remove the `player001` skip-login endpoint and button.
