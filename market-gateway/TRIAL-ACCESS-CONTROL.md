# S-TRADE five-day trial and access control

## Relationship to PR #329

This workstream stacks on PR #329 and reuses its `market_data_trials` and
`premium_entitlements` records. It does not create a second entitlement ledger.
The approved policy remains: one initial five-day live-data trial per eligible
authenticated user; after expiry, Demo Trading and Market Replay remain available;
an active Premium entitlement overrides trial expiry. Verified affiliate conversion
rewards remain governed by PR #329 and are not inferred from clicks.

## Trial lifecycle

- Only an authenticated, non-anonymous Supabase account can claim a trial.
- The database clock (`clock_timestamp()`) sets `started_at`; clients cannot
  supply or modify either timestamp.
- `ends_at` is exactly `started_at + interval '5 days'`.
- A primary key on `market_data_trials.user_id` and an atomic
  `INSERT ... ON CONFLICT` prevent duplicate grants under concurrent requests.
- Trial rows are immutable after creation. Client roles cannot read or write the
  underlying entitlement tables; the claim RPC returns only the caller's own result.
- Claim attempts are limited to three per account per rolling 24-hour window.
  This is an account-level abuse control, not a claim that device/IP identity
  farming is solved. Add edge/gateway IP-prefix throttling with keyed hashes before
  any public trial launch; do not collect raw IPs or device fingerprints in this
  schema.

## Access resolution

1. A Premium entitlement is active only when status is `active`, its server-issued
   `starts_at <= now`, and `ends_at > now`.
2. Otherwise, a trial is active only when the stored window is exactly five days,
   `started_at <= now`, and `ends_at > now`.
3. Otherwise, the user receives Demo mode. Demo Trading and Market Replay are
   always available, including after trial expiry.
4. Live market data additionally requires the independent market-data rights gate
   from PR #329 / the existing market-data compliance gate.

The pure policy helper defaults `entitlementGateEnabled` to false. It does not
wire itself into production market-feed routes. A later integration must explicitly
enable the gate only after compliance, provider display/redistribution rights,
regulatory clearance, payment verification, and end-to-end tests are approved.

## Explicit non-goals and release boundary

- No hosted Supabase migration or write is performed by this PR.
- No Production feature flag is enabled; no deployment or merge.
- No live market feed, real broker order, scheduled LIMIT worker, or Crypto code is
  touched.
- No trial reset, extension, or second trial is supported.
- PR #329's one-time Premium plans and verified 90-day affiliate reward policy remain
  authoritative.
