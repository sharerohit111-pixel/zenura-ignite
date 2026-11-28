# S-TRADE Workstream 5 — Live Market Data & Provider APIs

**Branch:** feature/s-trade-live-market-data-provider-apis-2026-11-29  
**Base:** Premium/affiliate integration candidate at b0052cf41688fa9a12b87a4b917e00b56ea2b018  
**Disposition:** Engineering work only. No provider credentials, subscription purchase, live feed activation, hosted writes, deployment or merge.

## Provider terms and technical evidence (reviewed 2026-11-29)

| Provider | Officially documented capabilities | Officially stated price evidence | S-TRADE decision |
|---|---|---|---|
| Upstox | REST quotes/candles, V3 WebSocket, LTPC/Full depth, instrument master. V3 normal limits: 2 connections/user; Full up to 2,000 individual keys and 1,500 combined; standard REST 50 req/sec. | Standard API has no charge stated in current rate-limit page; Plus is paid for additional feed capacity and D30 depth. This does not grant redistribution rights. | **Not approved for public S-TRADE.** Current API Usage Policy expressly disallows displaying API market data to other users, including free/paid educational or paper-trading apps. Private account use only. |
| FYERS | Quotes, historical candles, Data Socket, 5-level depth and TBT depth; Standard Data Socket 100 symbols, Prime 5,000; reconnect supported by SDK. | Official FYERS support/product pages currently say Trading API, quotes, historical and market data are free; Prime extends limits/features. Verify account-specific terms at activation. | **Conditional only.** FYERS API terms contemplate personal and public/client-facing trading platforms, but public platform development is subject to applicable SEBI/exchange/depository rules and approvals; API terms allow limits and monitoring. No written S-TRADE distribution/simulator approval or legal clearance is on file. |
| Angel One SmartAPI | Live Market Data LTP/OHLC/FULL, 5-level depth, historical candles and WebSocket 2.0. Market quote endpoint 10 req/sec, 500/min, 5,000/hour; historical 3/sec, 180/min, 5,000/hour; WebSocket up to 3 connections and 1,000 token-mode subscriptions/session. | Official SmartAPI FAQ says SmartAPI is free, including historical data. This does not grant downstream redistribution rights. | **Conditional only.** SmartAPI moderator responses say account price feeds cannot be redistributed by the end-user to third parties. Obtain explicit written S-TRADE rights and upstream exchange rights. |
| Dhan / Zerodha | Not evaluated for implementation. | Not evaluated. | Explicitly excluded by owner request. |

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
- Angel One SmartAPI redistribution statements: https://smartapi.angelbroking.com/smartapi/forum/groups/global-moderators
- SEBI 24 May 2024 real-time data sharing circular: https://www.sebi.gov.in/sebi_data/attachdocs/may-2024/1716559553659.pdf

## Implementation and safety

- FYERS adapter is isolated in `lib/fyers-market-data-adapter.js`; network/OAuth/socket/binary decoder are injected. It normalizes quote, candles, depth, instrument master and stream handles into the provider-neutral contract.
- Existing Upstox and Angel One adapters remain unchanged. Their existing strict timestamp, depth and instrument identity validation remains in force.
- FYERS is changed from a blanket prohibited status to approval-required because its published API terms describe public/client platform use subject to regulatory approvals; this is not a grant of data rights. Runtime still requires account entitlement plus separate provider rights and regulatory approval references.
- Upstox policy explicitly reflects its API Usage Policy's prohibition on showing API market data to other users. Account OAuth cannot bypass this restriction.
- Angel One policy remains approval-required; official API capability and FAQ pricing do not imply redistribution permission.
- No provider failover may bypass the per-provider entitlement and global dual-approval checks. A failed or denied provider must fail closed rather than fall through to an unapproved feed.
- Demo must use deterministic synthetic fixtures only. Never label broker data as Demo, never mix synthetic and provider events, and never use provider fallback to populate Demo.
- Quote/depth freshness, provider identity, instrument identity, exchange identity, source sequence, entitlement reference, and timestamp ordering must be validated before use.
- No real broker orders are implemented or invoked by this workstream.

## Release blockers

1. Written S-TRADE-specific provider approval for public display, paper simulation, downstream users, derived data, cache/retention, device/user limits and attribution.
2. Written upstream NSE/BSE data rights and any sublicensing permissions.
3. Indian securities counsel review of SEBI's real-time data sharing and virtual trading/gaming advisories and applicable 2026 amendments.
4. Separate provider-specific API subscription/account entitlement verification; no pricing page substitutes for entitlement.
5. Exact-head CI, end-to-end reconnect/heartbeat tests and browser Demo-vs-Live isolation tests.

Until all documentary gates are satisfied, both market-data approval environment flags must remain false/unset. Do not purchase any subscription or deploy/enable live data.
