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

## Verified provider evidence and adapter status (reviewed 2026-11-29)
- **Upstox — unavailable for automatic conversion ingestion.** Its public webhook contract covers order and GTT-order updates, not account-opening/referral conversions: https://upstox.com/developer/api-documentation/webhook/. Upstox's public Refer & Earn page describes the customer's referral flow and offer eligibility, while its Partner program describes a separate partner dashboard and account-opening incentives: https://upstox.com/refer-and-earn/ and https://upstox.com/become-sub-broker/. None of these public pages documents an authenticated conversion callback, partner export schema, or sub-ID field that can carry this S-TRADE click token.
- **FYERS — dashboard-only evidence; automatic adapter disabled.** The official My Referral dashboard exposes Yet to Open, Account Opened, Traded and Prime Subscribed stages: https://support.fyers.in/portal/en/kb/articles/how-can-i-track-the-status-of-my-fyers-referrals. The referral flow requires its own referral link, OTP verification, account opening within 45 days, and a first eligible trade for the first-trade reward: https://support.fyers.in/portal/en/kb/articles/how-to-share-your-fyers-referral-link. Public FYERS order postbacks are trading-order status updates, not referral conversions: https://fyers.in/api-docs/v3/api/trading/webhooks/. No public third-party referral API/export callback carrying S-TRADE's token is documented.
- **Angel One — DRA-dashboard-only evidence; automatic adapter disabled.** Official DRA material describes the DRA Dashboard NXT 2.0 and its lead/client/earnings analysis: https://www.angelone.in/dra. Its terms say referral incentive disbursement is subject to account opening and/or first trade, but do not publish an authenticated conversion webhook or export schema: https://www.angelone.in/terms-and-conditions. SmartAPI postbacks are order updates, not account-opening events: https://smartapi.angelone.in/docs/ResponseStructure.

The provider-specific capability matrix is implemented in market-gateway/lib/affiliate-provider-adapters.js and returns explicit 503 error codes. The adapters are intentionally fail-closed; they do not reinterpret trading webhooks, dashboard labels, or browser claims as verified conversions. This is an honest integration boundary, not a claim that automatic conversion ingestion is live.

## Conversion review lifecycle
- Trusted service-role ingestion may create a **pending** event through record_pending_affiliate_conversion; pending events never issue Premium.
- A provider-authenticating adapter may promote only the exact matching pending event (same broker, provider event ID, click, and provider timestamp) to **verified**. The existing atomic RPC then issues at most one 90-day Premium entitlement.
- Provider-authenticated rejection may close a matching pending event as **rejected**; events outside the click's 90-day attribution window are also **rejected**. Rejected events are terminal. Replayed, already verified, or rejected provider event IDs cannot issue a second reward or be promoted.
- The API and report expose Pending, Verified and Rejected separately; all-time summary and per-broker status totals use exact database counts, while detail rows are limited to the latest 500 records.
- The SQL regression workflow tests pending state, no-reward behavior, matching promotion, provider rejection, duplicate replay, rejected terminal state, and the 90-day reward boundary.

Because the supplied short URLs must remain unchanged, S-TRADE's internal click token is not injected into any broker URL. Do not guess query parameters, match conversions by timing, treat a click as an account opening, or activate rewards from unverified dashboard screenshots/claims. Automatic ingestion remains disabled until each broker provides a documented, authenticated conversion event or approved export that can be reliably mapped to the original click token. A separately approved evidence-import process would require its own operator authorization and evidence policy before it can verify or reward any conversion.
