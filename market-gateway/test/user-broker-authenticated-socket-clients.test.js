"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { loadConnection } = require("../lib/user-broker-authenticated-socket-clients");

function makeDb(row, error = null) {
  const filters = [];
  return {
    filters,
    from(table) {
      assert.equal(table, "broker_connections");
      return {
        select(columns) {
          assert.equal(columns, "connection_status,access_token_ciphertext,token_expires_at,provider_account_ref");
          return this;
        },
        eq(column, value) { filters.push([column, value]); return this; },
        async maybeSingle() { return { data: row, error }; },
      };
    },
  };
}

const validEnvelope = Object.freeze({
  v: 1, iv: "AAAAAAAAAAAAAAAA", tag: "AAAAAAAAAAAAAAAAAAAAAA==", data: "AQ==",
});

test("loadConnection accepts the AES-GCM object envelope persisted by broker OAuth", async () => {
  const row = {
    connection_status: "connected",
    access_token_ciphertext: validEnvelope,
    token_expires_at: new Date(Date.now() + 60_000).toISOString(),
    provider_account_ref: "account-1",
  };
  const db = makeDb(row);
  const fixedNow = Date.parse("2026-12-01T00:00:00Z");
  row.token_expires_at = new Date(fixedNow + 60_000).toISOString();
  assert.equal(await loadConnection({ serviceDb: db, userId: "user-1", brokerName: "fyers", now: () => fixedNow }), row);
  assert.deepEqual(db.filters, [["user_id", "user-1"], ["broker_name", "fyers"]]);
});

test("loadConnection rejects malformed or legacy plaintext ciphertext values", async () => {
  for (const value of ["plaintext-token", {}, { v: 2, iv: "a", tag: "b", data: "c" },
    { v: 1, iv: "a", tag: "b", data: "c" }]) {
    const db = makeDb({
      connection_status: "connected",
      access_token_ciphertext: value,
      token_expires_at: new Date(Date.now() + 60_000).toISOString(),
    });
    await assert.rejects(
      loadConnection({ serviceDb: db, userId: "user-1", brokerName: "fyers" }),
      error => error.status === 403,
    );
  }
});

test("loadConnection rejects expired sessions and database lookup errors", async () => {
  const expiredDb = makeDb({
    connection_status: "connected",
    access_token_ciphertext: validEnvelope,
    token_expires_at: new Date(Date.now() - 1).toISOString(),
  });
  await assert.rejects(
    loadConnection({ serviceDb: expiredDb, userId: "user-1", brokerName: "fyers" }),
    error => error.status === 403,
  );
  await assert.rejects(
    loadConnection({ serviceDb: makeDb(null, new Error("db unavailable")), userId: "user-1", brokerName: "fyers" }),
    error => error.status === 503,
  );
});


test("loadConnection evaluates token expiry against the injected clock", async () => {
  const fixedNow = Date.parse("2026-12-01T00:00:00Z");
  const db = makeDb({
    connection_status: "connected",
    access_token_ciphertext: validEnvelope,
    token_expires_at: new Date(fixedNow + 1).toISOString(),
  });
  await assert.rejects(
    loadConnection({ serviceDb: db, userId: "user-1", brokerName: "fyers", now: () => fixedNow + 1 }),
    error => error.status === 403,
  );
  assert.equal(
    await loadConnection({ serviceDb: db, userId: "user-1", brokerName: "fyers", now: () => fixedNow }),
    db && (await db.from("broker_connections").select("connection_status,access_token_ciphertext,token_expires_at,provider_account_ref").eq("user_id", "user-1").eq("broker_name", "fyers").maybeSingle()).data,
  );
});
