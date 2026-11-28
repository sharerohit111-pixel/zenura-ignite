# S-TRADE trial entitlement enforcement follow-up

- Stacks on PR #333, which itself stacks on PR #329. Reuses the canonical
  `market_data_trials` and `premium_entitlements` tables; no duplicate ledger.
- Adds a server-only database-clock entitlement resolver. Active Premium wins
  over a trial; revoked/future/expired Premium and expired/malformed trials deny
  live data and resolve to Demo.
- The shared Upstox token acquisition boundary checks the resolver before any
  quote, candle, option-chain, stream, or worker data request when the explicit
  `MARKET_DATA_ENTITLEMENT_GATE_ENABLED=true` switch is set. The switch remains
  false by default and must not be enabled in Production by this workstream.
- Adds a server-only trial claim endpoint. The database clock sets the exact
  five-day window. Per-account three-attempt/24-hour throttling from PR #333 is
  retained; a keyed HMAC IP hash adds a ten-new-accounts/24-hour shared-IP cap.
  Raw IP addresses and device fingerprints are not stored.
- Trial claims require `TRIAL_ABUSE_HASH_SECRET` (at least 32 random characters); if it is absent, the claim endpoint fails closed with HTTP 503.
- Demo Trading and Market Replay remain available regardless of entitlement.
- No hosted migration, Production flag change, deployment, or merge is performed.
