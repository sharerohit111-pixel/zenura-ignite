# S-TRADE Premium and affiliate reward foundation

This branch adds a server-only data model and deterministic policy helpers. It does not
activate paid access, grant rewards from clicks, or claim that a broker conversion has
been verified.

## Product policy
- New authenticated users receive one five-day live-data trial.
- After expiry, live data requires an active Premium entitlement. Demo Trading and
  Market Replay remain available.
- Active Premium overrides an expired trial.
- An affiliate click is attribution evidence only, never proof of Demat opening.
- A verified broker conversion may issue one 90-day Premium entitlement.
- Premium is a one-time purchase model; recurring mandates and auto-renewal are excluded.

## One-time Premium plan catalogue

- 1 month: INR 99 (30 days)
- 3 months: INR 199 (90 days)
- 6 months: INR 399 (180 days)
- 1 year: INR 799 (365 days)

These are the owner-approved display prices. Access must still be issued only after a
verified one-time payment webhook; this branch does not process payments yet.

## Verification boundary
The supplied partner URLs are short links. Do not append guessed tracking parameters:
the broker may discard them or invalidate the referral. Record authenticated outbound
clicks, then use only broker-supported sub-ID, webhook, partner API, or verified
conversion-export mechanisms. If no verifiable conversion signal exists, mark it
unavailable/manual review; never auto-grant Premium from a click alone. Do not store
Demat numbers, PAN, bank details, or raw provider account identifiers.

## Remaining integration
Add authenticated click recording and redirect, broker-specific conversion adapters,
payment-provider webhook verification, server-side entitlement checks in market-data
authorization, and a Premium badge/expiry view on the home screen. Do not apply this
migration or enable live-data gating until those integrations and regression tests pass.
