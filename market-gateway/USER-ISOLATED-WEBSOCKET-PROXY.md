# User-isolated market-feed WebSocket proxy

## Implemented transport primitives

- `lib/market-feed-websocket-ticket-store.js` issues short-lived (60-second by default), one-use, opaque tickets. Only a SHA-256 hash is retained in memory; ticket payloads bind user ID, tenant ID, provider ID and a bounded instrument allowlist.
- `lib/user-isolated-market-feed-websocket.js` accepts WebSocket upgrades only at `/market-feed/ws`, requires an exact allowlisted HTTPS Origin and the `s-trade.v1` subprotocol plus one-time ticket, enforces one active socket per user/tenant/provider, and uses the existing authenticated fanout for per-instrument authorization and dispatch.
- Browser messages are limited to ping; clients cannot alter the provider or instrument allowlist after ticket issuance.
- Payload sizes, instrument counts, connection counts and handshake origins are bounded. The proxy does not expose provider credentials or broker tokens to the browser.
- Tests cover one-use tickets, origin/activation rejection, per-user instrument isolation, entitlement denial and socket lifecycle.

## Runtime integration boundary

These modules are transport primitives, not a claim that the production gateway WebSocket endpoint is already live. The current gateway has a working Upstox SSE provider stream. The new WebSocket transport still needs to be mounted by the gateway host and connected to the canonical provider event source. FYERS and Angel One provider-specific stream clients also need to be wired to their existing provider-neutral adapters and verified with controlled account fixtures before the WebSocket path can be considered end-to-end complete.

Do not send raw broker frames directly to browser clients. Provider events must first pass native-instrument resolution, freshness/order validation, provider attribution, user/tenant entitlement checks and the market-data rights gate before dispatch through the fanout.

## Activation

- `ENABLE_USER_BROKER_FEEDS` defaults to `false`.
- The flag is a master kill switch, not an entitlement grant. The existing written market-data rights and regulatory approval gate remains independently required.
- No provider feed is activated by this PR. No live broker credentials are required for deterministic tests.
