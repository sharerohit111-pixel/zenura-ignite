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

## Current provider verification evidence
- Upstox's published developer webhook documentation describes order and GTT-order updates, not account-opening/referral conversion notifications: https://upstox.com/developer/api-documentation/webhook/
- FYERS documents referral-stage visibility inside the broker's own Refer & Earn / My Referral area, including Yet to Open, Account Opened and Traded states; the public support article does not document a partner webhook/API for exporting those events: https://support.fyers.in/portal/en/kb/articles/how-can-i-track-the-status-of-my-fyers-referrals
- FYERS referral eligibility also depends on account activation and first eligible trade; the public support flow requires use of the broker's own referral link and does not document a third-party callback carrying S-TRADE's internal click token: https://support.fyers.in/portal/en/kb/articles/how-to-share-your-fyers-referral-link
- No Angel One affiliate conversion webhook/export contract is assumed by this implementation.

Because the supplied URLs must remain unchanged, S-TRADE's internal click token is not injected into the broker URL. A provider adapter can correlate a conversion only if the broker supplies a documented, authenticated sub-ID/event mapping that carries the token, or an approved evidence-import process is separately implemented. Do not guess URL parameters or match conversions by timing alone.
