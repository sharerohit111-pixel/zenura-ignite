# Cross-Instance Upstox Stream Revocation

## Current authoritative path

Cross-instance stream revocation currently uses the Supabase stream-lease row, not Redis Pub/Sub.

1. The authenticated disconnect route calls `disconnect_upstox_connection(user_id, now_ms)`.
2. The database transaction advances the connection generation, removes the stored Upstox connection, and marks every `paper_market_stream_leases` row for that user as revoked with its expiry set to the disconnect timestamp.
3. The same gateway process stops its local stream immediately through `activeUserStreams`.
4. A stream on another gateway replica has no shared in-memory callback. Its independent lease heartbeat calls `renew_paper_market_stream_lease(user_id, lease_id, now_ms, ttl_ms)`. The database returns false for the revoked or replaced lease, and the gateway closes that remote stream through the heartbeat loss callback.
5. If the lease renewal RPC errors or times out, the stream also fails closed.

## Detection bound

The current gateway heartbeat interval is 20 seconds and its renewal timeout is 8 seconds. Remote-replica revocation is therefore eventual: normally detected on the next heartbeat (up to roughly one interval, plus RPC/processing latency). The database revocation itself is authoritative immediately; the remote process learns it on its next renewal. Do not describe this as instantaneous push delivery.

## Redis boundary

The Redis publisher, subscriber and authenticated fan-out remain isolated injected adapters. The Redis runtime integration plan explicitly says no Redis client, managed Redis instance, TLS/ACL configuration, VPC egress, or dedicated subscriber runtime has been selected or provisioned. Do not add a Redis revocation channel or claim Redis-based cross-instance propagation until that infrastructure and its operational ownership are approved and implemented.

When the Redis runtime is separately approved, its revocation notification may reduce propagation latency, but the Supabase lease check must remain authoritative. A lost notification must never keep a revoked lease alive.

## Verification

- `supabase/tests/upstox_oauth_state_generation.sql` verifies disconnect marks the shared stream lease revoked and a subsequent lease renewal returns false.
- `market-gateway/test/stream-lease-cross-instance.integration.test.js` verifies two independent gateway replicas sharing the authoritative lease state: replica A disconnects, replica B's next heartbeat rejects its old lease and closes its stream; a replacement generation remains independently renewable.
- The test also verifies renewal RPC errors fail closed.

These are deterministic contract tests plus the disposable-PostgreSQL migration smoke test. They do not provision Redis or constitute a live multi-replica deployment test.
