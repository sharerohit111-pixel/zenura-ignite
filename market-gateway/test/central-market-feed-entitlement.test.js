"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createUserBrokerSessionEntitlementResolver } = require("../lib/central-market-feed");
const { encryptUpstoxToken } = require("../lib/upstox-token-crypto");

const NOW = 1_800_000_000_000;
const ENCRYPTION_KEY = Buffer.alloc(32, 13).toString("base64");
const validEnvelope = () => encryptUpstoxToken("valid-test-token", ENCRYPTION_KEY);

function makeDb(row) {
  const filters = [];
  return {
    filters,
    from(table) {
      assert.equal(table, "broker_connections");
      return {
        select(columns) {
          assert.equal(columns, "*");
          return this;
        },
        eq(column, value) {
          filters.push([column, value]);
          return this;
        },
        async maybeSingle() { return { data: row, error: null }; },
      };
    },
  };
}

for (const [providerId, brokerName] of [
  ["upstox", "upstox"],
  ["fyers", "fyers"],
  ["angelone", "angel_one"],
]) {
  test(providerId + " encrypted access_token_ciphertext is recognized for its own connected session", async () => {
    const db = makeDb({
      id: "connection-1",
      broker_name: brokerName,
      connection_status: "connected",
      access_token_ciphertext: validEnvelope(),
      token_expires_at: new Date(NOW + 60_000).toISOString(),
    });
    const resolve = createUserBrokerSessionEntitlementResolver({
      serviceDb: db,
      env: { ENABLE_USER_BROKER_FEEDS: "true" },
      clock: () => NOW,
    });
    const result = await resolve({
      principal: { userId: "user-1" },
      userId: "user-1",
      providerId,
    });
    assert.deepEqual(db.filters, [["user_id", "user-1"], ["broker_name", brokerName]]);
    assert.equal(result.mode, "per_user_broker_session");
    assert.equal(result.approved, true);
    assert.equal(result.paperTradingAllowed, true);
    assert.equal(result.redistributionAllowed, false);
    assert.equal(result.reference, "broker-session:connection-1");
  });
}

test("broker session entitlement rejects another user's connection", async () => {
  const db = makeDb({
    connection_status: "connected",
    access_token_ciphertext: validEnvelope(),
    token_expires_at: new Date(NOW + 60_000).toISOString(),
  });
  const resolve = createUserBrokerSessionEntitlementResolver({
    serviceDb: db,
    env: { ENABLE_USER_BROKER_FEEDS: "true" },
    clock: () => NOW,
  });
  assert.equal(await resolve({
    principal: { userId: "user-1" }, userId: "user-2", providerId: "fyers",
  }), null);
});

test("broker session entitlement rejects expired or disabled sessions", async () => {
  const db = makeDb({
    connection_status: "connected",
    access_token_ciphertext: validEnvelope(),
    token_expires_at: new Date(NOW - 1).toISOString(),
  });
  const resolve = createUserBrokerSessionEntitlementResolver({
    serviceDb: db,
    env: { ENABLE_USER_BROKER_FEEDS: "false" },
    clock: () => NOW,
  });
  assert.equal(await resolve({
    principal: { userId: "user-1" }, userId: "user-1", providerId: "fyers",
  }), null);
});


test("broker session entitlement rejects malformed encrypted envelopes", async () => {
  const db = makeDb({
    connection_status: "connected",
    access_token_ciphertext: { v: 1, iv: "iv", tag: "tag", data: "ciphertext" },
    token_expires_at: new Date(NOW + 60_000).toISOString(),
  });
  const resolve = createUserBrokerSessionEntitlementResolver({
    serviceDb: db,
    env: { ENABLE_USER_BROKER_FEEDS: "true" },
    clock: () => NOW,
  });
  assert.equal(await resolve({
    principal: { userId: "user-1" }, userId: "user-1", providerId: "fyers",
  }), null);
});


test("broker session entitlement rejects non-canonical base64 and invalid AES-GCM envelope lengths", async () => {
  for (const envelope of [
    { v: 1, iv: "iv", tag: "tag", data: "ciphertext" },
    { v: 1, iv: Buffer.alloc(12).toString("base64"), tag: Buffer.alloc(16).toString("base64"), data: "!!!!" },
    { v: 1, iv: Buffer.alloc(11).toString("base64"), tag: Buffer.alloc(16).toString("base64"), data: Buffer.from("x").toString("base64") },
  ]) {
    const db = makeDb({
      connection_status: "connected",
      access_token_ciphertext: envelope,
      token_expires_at: new Date(NOW + 60_000).toISOString(),
      // A malformed canonical value must not be rescued by a legacy alias.
      encrypted_session: "legacy-ciphertext",
    });
    const resolve = createUserBrokerSessionEntitlementResolver({
      serviceDb: db,
      env: { ENABLE_USER_BROKER_FEEDS: "true" },
      clock: () => NOW,
    });
    assert.equal(await resolve({
      principal: { userId: "user-1" }, userId: "user-1", providerId: "fyers",
    }), null);
  }
});


test("broker session entitlement preserves legacy encrypted alias when canonical column is null", async () => {
  const db = makeDb({
    connection_status: "connected",
    access_token_ciphertext: null,
    encrypted_session: "legacy-encrypted-session",
    token_expires_at: new Date(NOW + 60_000).toISOString(),
  });
  const resolve = createUserBrokerSessionEntitlementResolver({
    serviceDb: db,
    env: { ENABLE_USER_BROKER_FEEDS: "true" },
    clock: () => NOW,
  });
  const result = await resolve({
    principal: { userId: "user-1" }, userId: "user-1", providerId: "fyers",
  });
  assert.equal(result.mode, "per_user_broker_session");
});
