# S-TRADE Workstream 5 — Live Market Data & Provider APIs

**Branch:** feature/s-trade-live-market-data-provider-apis-2026-11-29  
**Disposition:** Draft engineering work only. No provider credentials, subscription purchase, live feed activation, deployment, hosted writes or merge.

## Provider terms and technical evidence (reviewed 2026-11-29)

| Provider | Official capabilities | Official price evidence | S-TRADE decision |
|---|---|---|---|
| Upstox | REST quotes/candles, V3 WebSocket, LTPC/Full depth, instrument master. V3 normal limits: 2 connections/user; Full up to 2,000 individual keys and 1,500 combined; standard REST 50 req/sec. | Standard API no charge stated on current rate-limit page; Plus is paid for extra feed capacity and D30 depth. | Not approved for public S-TRADE: API Usage Policy expressly restricts displaying API market data to other users. |
| FYERS | Quotes, historical candles, Data Socket, 5-level depth and TBT depth; Standard Data Socket 100 symbols, Prime 5,000. | Official support says Trading API, quotes, historical and market data currently free; Prime extends limits/features. | Approval-required only. Public/client platform use is subject to applicable SEBI/exchange/depository rules and approvals. No S-TRADE redistribution or simulator approval on file. |
| Angel One SmartAPI | LTP/OHLC/FULL market data, 5-level depth, historical candles and WebSocket 2.0. Market quote endpoint 10 req/sec, 500/min, 5,000/hour; historical 3/sec, 180/min, 5,000/hour; WebSocket up to 3 connections and 1,000 token-mode subscriptions/session. | Official SmartAPI FAQ says SmartAPI including historical data is free. | Approval-required only. SmartAPI technical access and FAQ pricing do not grant downstream redistribution rights; obtain explicit written S-TRADE permission. |
| Dhan / Zerodha | Not evaluated. | Not evaluated. | Explicitly excluded by owner request. |

### Official URLs
- Upstox API Usage Policy: https://upstox.com/developer/api-documentation/api-usage-policy/
- Upstox V3 Market Data Feed: https://upstox.com/developer/api-documentation/v3/get-market-data-feed/
- Upstox rate limits: https://upstox.com/developer/api-documentation/rate-limiting/
- FYERS API Terms: https://fyers.in/terms-and-conditions-api
- FYERS WebSockets: https://fyers.in/api-docs/v3/api/websockets/
- FYERS quotes: https://fyers.in/api-docs/v3/api/market-data/quotes/
- FYERS API pricing/support: https://support.fyers.in/portal/en/kb/articles/does-fyers-charge-any-subscription-fees-for-trading-api
- Angel One SmartAPI Market Data: https://smartapi.angelone.in/docs/MarketData
- Angel One SmartAPI FAQ: https://smartapi.angelone.in/faq
- Angel One SmartAPI forum: https://smartapi.angelbroking.com/smartapi/forum/groups/global-moderators
- SEBI real-time data sharing circular: https://www.sebi.gov.in/sebi_data/attachdocs/may-2024/1716559553659.pdf

## Implementation
- `lib/fyers-market-data-adapter.js`: isolated injected FYERS adapter for quotes, depth, historical candles, instrument master and stream handles.
- `lib/provider-market-data-adapters.js`: existing Upstox and Angel One adapters retained.
- `lib/provider-paper-trading-policy.js`: Upstox public multi-user display is blocked by policy; FYERS and Angel One require explicit rights and regulatory approval; unknown providers fail closed. Dhan and Zerodha remain excluded.
- `lib/resilient-market-stream.js`: injected provider-neutral heartbeat watchdog and bounded exponential reconnect supervisor. Heartbeats are separate from trade ticks; stale callbacks are rejected by generation; reconnect attempts are capped; stop cancels timers and closes transport. Retry budget now persists across short-lived socket opens and resets only after a verified heartbeat, preventing an endless reconnect loop when each connection opens but never becomes healthy.
- Existing router and central feed retain dual documentary approvals, provider entitlements, source attribution, freshness validation, bounded queues and fail-closed publishing.
- Demo remains deterministic synthetic fixtures only. No provider fallback may populate Demo or bypass rights checks.

## Verification status
- Focused Workstream 5 GitHub Actions run 46196918013 on commit `7217a6c47967b0cca4b4901979cf47f3c413c650`: **74 tests passed, 0 failed**. This includes provider adapters, entitlement and distribution policy, router, instrument route contract, central feed, Redis transport and heartbeat/reconnect tests.
- A broader market-gateway regression run exposed one stale test assertion that still classified FYERS as prohibited. The assertion was corrected to match the updated approval-required policy. The full gateway suite has **not** been rerun after that correction; do not label the full suite passed.
- Follow-up regression CI run **46197507416** on head `f49ba7d53147a0f051afa312e48cbb3f1313002e` passed. Coverage was expanded to include provider failover/router, rights gate, distribution compliance, instrument route contract, provider health, stream lifecycle/reconnect, Upstox and Angel One decoders, and FYERS connection management.
- The reconnect-budget regression test verifies that repeated connections without heartbeat exhaust the finite retry budget, while a verified heartbeat resets the budget for a subsequent recovery cycle.
- Provider SDK binary decoding, exact provider heartbeat-frame semantics, auth-expiry reconnect, cross-process worker lease, end-to-end provider failover, browser Demo-vs-Live isolation and licensed NSE/BSE distribution remain release blockers.

## Release blockers
1. Written S-TRADE-specific provider permission for public display, paper simulation, downstream users, derived data, cache/retention, user/device limits and attribution.
2. Written upstream NSE/BSE data rights and sublicensing permissions.
3. Indian securities counsel review of SEBI real-time data sharing and virtual trading/gaming advisories and applicable amendments.
4. Provider-specific API account/entitlement verification. No no-cost pricing statement substitutes for data rights.
5. Full gateway regression rerun and provider-specific end-to-end tests.

Until documentary gates are satisfied, both market-data approval environment flags must remain false/unset. Do not purchase subscriptions, deploy or enable production live data.
