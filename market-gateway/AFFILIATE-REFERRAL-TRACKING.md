# S-TRADE affiliate referral tracking

## Scope
This module records authenticated broker referral clicks, creates opaque per-click attribution tokens, redirects only to owner-approved broker short links, accepts conversions only through a broker adapter that verifies provider authenticity, prevents duplicate provider events/rewards, enforces the 90-day click attribution window, and exposes the signed-in user's affiliate report.

## Approved destinations
- Upstox: https://upstox.onelink.me/0H1s/5CAYMN
- FYERS: https://fyers.onelink.me/cj1P/l3nujhwy
- Angel One: https://angel-one.onelink.me/Wjgr/gw4o5lz2

These exact URLs are used without appended query strings or guessed provider parameters. The opaque token remains on S-TRADE's own redirect endpoint and is stored only as a SHA-256 hash.

## API
- POST /affiliate/click — authenticated; body { "broker": "upstox|fyers|angel_one" }; creates a 256-bit token and a 90-day attribution record.
- GET /affiliate/redirect/:broker/:token — validates the token and expiry, then redirects to the exact approved short URL.
- POST /affiliate/webhooks/:broker — only enabled when a broker-specific adapter is injected. The adapter must authenticate the provider request and return verified event ID, attribution token, evidence reference and event timestamps. No adapter is assumed or fabricated.
- GET /affiliate/report — authenticated per-user counts and click/conversion/reward rows.

## Conversion and reward rules
The database RPC records one verified provider event per broker/event ID. The conversion timestamp must fall between the recorded click and its 90-day expiry. A unique entitlement source reference prevents duplicate rewards. A reward starts at evidence verification time and lasts exactly 90 days. Clicks, client-submitted claims, and unverified events never issue Premium.

## Evidence and privacy
Only an adapter-verified evidence reference and provider event ID are retained. Do not store PAN, Demat account numbers, bank details, raw broker account identifiers, or client-supplied verification claims. If the broker does not offer a verifiable event/export/sub-ID mechanism, its adapter must remain disabled and conversions require a separately reviewed evidence process; do not infer success from a redirect or click.

## Deployment boundary
The migration is draft-only and depends on PR #329's base migration. Do not apply migrations, configure live webhook credentials, deploy, merge, or activate any production integration as part of this workstream.
