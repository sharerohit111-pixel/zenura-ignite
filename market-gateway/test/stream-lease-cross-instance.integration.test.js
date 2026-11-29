"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createLeaseHeartbeat } = require("../lib/lease-heartbeat");

function sharedLeaseDatabase(initialLease, clock) {
  const lease = { ...initialLease };
  return {
    lease,
    async rpc(name, args) {
      if (name === "disconnect_upstox_connection") {
        lease.revoked = true;
        lease.expiresAtMs = args.p_now_ms;
        lease.updatedAtMs = args.p_now_ms;
        return { data: 1, error: null };
      }
      if (name === "renew_paper_market_stream_lease") {
        const active = lease.userId === args.p_user_id &&
          lease.leaseId === args.p_lease_id &&
          lease.revoked !== true &&
          Number.isSafeInteger(lease.expiresAtMs) &&
          lease.expiresAtMs > args.p_now_ms;
        if (active) {
          lease.expiresAtMs = args.p_now_ms + args.p_ttl_ms;
          lease.updatedAtMs = args.p_now_ms;
        }
        return { data: active, error: null };
      }
      throw new Error("Unexpected RPC: " + name);
    },
  };
}

function makeRemoteReplicaHeartbeat({ serviceDb, userId, leaseId, clock, onLost, onError = () => {} }) {
  return createLeaseHeartbeat({
    renew: async () => {
      const result = await serviceDb.rpc("renew_paper_market_stream_lease", {
        p_user_id: userId,
        p_lease_id: leaseId,
        p_now_ms: clock(),
        p_ttl_ms: 30000,
      });
      return !result.error && result.data === true;
    },
    onLost,
    onError,
    intervalMs: 20000,
    timeoutMs: 8000,
    schedule: () => 1,
    cancel: () => {},
    scheduleTimeout: () => 2,
    cancelTimeout: () => {},
  });
}

test("disconnect on replica A revokes the shared lease and the next replica B heartbeat closes its stream", async () => {
  let now = 1_800_000_000_000;
  const userId = "a0a0a0a0-a0a0-4a0a-8a0a-a0a0a0a0a0a0";
  const leaseId = "b0b0b0b0-b0b0-4b0b-b0b0-b0b0b0b0b0b0";
  const serviceDb = sharedLeaseDatabase({
    userId,
    leaseId,
    expiresAtMs: now + 30000,
    updatedAtMs: now,
    revoked: false,
  }, () => now);

  let remoteStreamClosed = 0;
  let remoteErrors = 0;
  const replicaBHeartbeat = makeRemoteReplicaHeartbeat({
    serviceDb,
    userId,
    leaseId,
    clock: () => now,
    onLost: () => { remoteStreamClosed += 1; },
    onError: () => { remoteErrors += 1; },
  });

  // This is the authoritative disconnect RPC executed by replica A.
  const disconnected = await serviceDb.rpc("disconnect_upstox_connection", {
    p_user_id: userId,
    p_now_ms: now + 1,
  });
  assert.equal(disconnected.data, 1);
  assert.equal(serviceDb.lease.revoked, true);

  // Replica B has no local activeUserStreams entry for this user. It learns
  // revocation through the shared database lease on its next heartbeat.
  now += 2;
  await replicaBHeartbeat.tick();

  assert.equal(remoteStreamClosed, 1);
  assert.equal(remoteErrors, 0);
  assert.equal(replicaBHeartbeat.stop(), false);
});

test("a revoked old connection generation cannot renew after a replacement lease is acquired", async () => {
  let now = 1_800_000_000_000;
  const userId = "c0c0c0c0-c0c0-4c0c-c0c0-c0c0c0c0c0c0";
  const oldLeaseId = "d0d0d0d0-d0d0-4d0d-d0d0-d0d0d0d0d0d0";
  const serviceDb = sharedLeaseDatabase({
    userId,
    leaseId: oldLeaseId,
    expiresAtMs: now + 30000,
    updatedAtMs: now,
    revoked: false,
  }, () => now);

  let oldStreamClosed = 0;
  const oldHeartbeat = makeRemoteReplicaHeartbeat({
    serviceDb, userId, leaseId: oldLeaseId, clock: () => now,
    onLost: () => { oldStreamClosed += 1; },
  });

  await serviceDb.rpc("disconnect_upstox_connection", {
    p_user_id: userId,
    p_now_ms: now + 1,
  });
  const newLeaseId = "e0e0e0e0-e0e0-4e0e-e0e0-e0e0e0e0e0e0";
  Object.assign(serviceDb.lease, {
    leaseId: newLeaseId,
    expiresAtMs: now + 30000,
    updatedAtMs: now + 2,
    revoked: false,
  });

  now += 3;
  await oldHeartbeat.tick();
  assert.equal(oldStreamClosed, 1);
  const newLease = await serviceDb.rpc("renew_paper_market_stream_lease", {
    p_user_id: userId,
    p_lease_id: newLeaseId,
    p_now_ms: now,
    p_ttl_ms: 30000,
  });
  assert.equal(newLease.data, true);
});

test("shared lease renewal errors fail closed on the remote replica", async () => {
  let closed = 0;
  let reported = 0;
  const heartbeat = makeRemoteReplicaHeartbeat({
    serviceDb: { async rpc() { return { data: null, error: new Error("database unavailable") }; } },
    userId: "user",
    leaseId: "lease",
    clock: () => 1000,
    onLost: () => { closed += 1; },
    onError: () => { reported += 1; closed += 1; },
  });
  await heartbeat.tick();
  assert.equal(closed, 1);
  assert.equal(reported, 1);
});
