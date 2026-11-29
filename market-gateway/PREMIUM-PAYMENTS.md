# S-TRADE Premium Payments — staged design

## Approved one-time plans
- 1 month / 30 days — ₹99
- 3 months / 90 days — ₹199
- 6 months / 180 days — ₹399
- 1 year / 365 days — ₹799

No recurring mandate, auto-renewal, or subscription debit is implemented.

## Safety mode
The gateway accepts checkout creation only when all conditions hold:
- `PREMIUM_PAYMENTS_ENABLED=true`
- `PAYMENT_MODE=test`
- `RAZORPAY_KEY_ID` starts with `rzp_test_`
- test key secret and webhook secret are configured

Live Razorpay keys and `PAYMENT_MODE=live` fail closed. Keep the feature flag off until test credentials, webhook endpoint and staging validation are configured. Never add secrets to Git, browser bundles, or migration files.

## Lifecycle
1. Authenticated server creates a local order from the fixed server-side plan catalogue.
2. Per-user idempotency key prevents duplicate local orders.
3. Server creates a Razorpay test order and binds its provider order ID to the local order.
4. Checkout signature is checked server-side, but this alone does not activate Premium.
5. Only a webhook with valid HMAC-SHA256 over the exact raw request body can update payment state. Payment RPCs use invoker security and are executable only by the service role; per-user advisory locking serializes entitlement extensions.
6. Unique provider event IDs prevent webhook replay; unique provider payment IDs and entitlement source references prevent duplicate grants.
7. A captured event must match local provider order ID, exact amount and INR currency. The transaction marks paid and inserts a Premium entitlement atomically.
8. Failed payments never grant access. Cancellation applies only to unpaid local orders. Processed refunds revoke the linked entitlement; partial refunds are flagged for review and also revoke access.
9. History is private and returned only after Supabase authentication.

## Webhook setup (test environment only)
Configure Razorpay test webhook events: `payment.captured`, `payment.failed`, and `refund.processed`. Set the exact gateway URL ending in `/premium/webhook`. The handler uses `x-razorpay-signature` and `x-razorpay-event-id`. Preserve the raw body when parsing JSON.

## Frontend gateway configuration
The Premium page reads the existing `market-gateway-url` meta setting. It is intentionally blank in this draft, matching the current Paper Trading page. Set it only in the approved staging deployment configuration after the test gateway is deployed; until then checkout/history requests fail closed as not configured.

## Database
`20261129120000_premium_payment_orders.sql` is a draft migration. It creates server-only payment/event tables and service-role RPCs. Do not apply it to hosted Supabase from this PR. It is based on the Premium entitlement tables from the separate PR #329 branch.

## Release gates
- Run `npm test` and `npm run check` in `market-gateway`.
- Apply migration only in isolated Supabase staging after schema review.
- Configure test-only Razorpay credentials and webhook secret in staging secrets.
- Verify duplicate, mismatched amount/currency, forged signature, failed payment, refund, cancel, and concurrent idempotency cases.
- Do not enable live gateway mode, collect real money, merge, deploy, or apply hosted migrations from this workstream.
