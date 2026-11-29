"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createLeaseRevocationSubscriber } = require("../lib/lease-revocation-subscriber");

function fakeClient() {
  const state = { handler: null, status: null, channelName: null, config: null, removed: 0 };
  const client = {
    channel(name) {
      state.channelName = name;
      return {
        on(event, config, handler) {
          state.event = event;
          state.config = config;
          state.handler = handler;
          return this;
        },
        subscribe(callback) {
          state.status = callback;
          return this;
        },
      };
    },
    async removeChannel() { state.removed += 1; },
  };
  return { client, state };
}

const BASE = {
  userId: "user-1",
  leaseId: "lease-current",
  acquiredAtMs: 1000,
};

test("subscribes to the exact user's lease updates and reconciles on subscribe", async () => {
  const { client, state } = fakeClient();
  let verifications = 0;
  const subscriber = createLeaseRevocationSubscriber({
    client, ...BASE,
    verifyLease: async () => { verifications += 1; return true; },
    onRevoked: () => assert.fail("active lease must not be revoked"),
  });
  assert.equal(state.event, "postgres_changes");
  assert.deepEqual(state.config, {
    event: "UPDATE", schema: "public", table: "paper_market_stream_leases",
    filter: "user_id=eq.user-1",
  });
  assert.equal(state.channelName, "paper-market-stream-lease:user-1:lease-current");
  state.status("SUBSCRIBED");
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(verifications, 1);
  assert.equal(subscriber.stop(), true);
  assert.equal(subscriber.stop(), false);
  assert.equal(state.removed, 1);
});

test("revoked and replaced current-generation lease events terminate once", () => {
  for (const row of [
    { user_id: "user-1", lease_id: "lease-current", revoked: true, expires_at_ms: 9000, updated_at_ms: 1100 },
    { user_id: "user-1", lease_id: "lease-replacement", revoked: false, expires_at_ms: 9000, updated_at_ms: 1100 },
  ]) {
    const { client, state } = fakeClient();
    const reasons = [];
    createLeaseRevocationSubscriber({
      client, ...BASE, clock: () => 1200,
      verifyLease: async () => true,
      onRevoked: reason => reasons.push(reason),
    });
    state.handler({ new: row });
    state.handler({ new: row });
    assert.deepEqual(reasons, ["lease_revoked_or_replaced"]);
    assert.equal(state.removed, 1);
  }
});

test("ignores another user, malformed rows and delayed stale-generation events", () => {
  const { client, state } = fakeClient();
  let revoked = 0;
  createLeaseRevocationSubscriber({
    client, ...BASE, clock: () => 1200,
    verifyLease: async () => true,
    onRevoked: () => revoked++,
  });
  state.handler({ new: { user_id: "other", lease_id: "other", revoked: true, updated_at_ms: 2000 } });
  state.handler({ new: { user_id: "user-1", lease_id: "old", revoked: true, updated_at_ms: 999 } });
  state.handler({ new: null });
  assert.equal(revoked, 0);
});

test("rechecks the database lease after Realtime recovery", async () => {
  const { client, state } = fakeClient();
  let checks = 0;
  let revoked = 0;
  createLeaseRevocationSubscriber({
    client, ...BASE,
    verifyLease: async () => ++checks === 1,
    onRevoked: () => revoked++,
  });
  state.status("SUBSCRIBED");
  await Promise.resolve();
  await Promise.resolve();
  state.status("CHANNEL_ERROR", new Error("temporary outage"));
  state.status("SUBSCRIBED");
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(checks, 2);
  assert.equal(revoked, 1);
  assert.equal(state.removed, 1);
});

test("channel outages report diagnostics without revoking the lease", () => {
  const { client, state } = fakeClient();
  const errors = [];
  createLeaseRevocationSubscriber({
    client, ...BASE,
    verifyLease: async () => true,
    onRevoked: () => assert.fail("channel outage is not proof of lease revocation"),
    onError: error => errors.push(error.message),
  });
  state.status("CHANNEL_ERROR", new Error("realtime unavailable"));
  assert.deepEqual(errors, ["realtime unavailable"]);
});

test("rejects invalid dependencies", () => {
  assert.throws(() => createLeaseRevocationSubscriber({}), TypeError);
});
