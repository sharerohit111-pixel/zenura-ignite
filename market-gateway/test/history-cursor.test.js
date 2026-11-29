"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { encodeHistoryCursor, decodeHistoryCursor, historyCursorFilter } = require("../lib/history-cursor");

const row = { created_at: "2026-11-29T02:45:48.123456+00:00", order_id: "a".repeat(64) };

test("history cursor round-trips stable timestamp and immutable order id", () => {
  const token = encodeHistoryCursor(row);
  const cursor = decodeHistoryCursor(token);
  assert.deepEqual(cursor, { createdAt: row.created_at, orderId: row.order_id });
  assert.equal(historyCursorFilter(cursor),
    "created_at.lt.2026-11-29T02:45:48.123456+00:00,and(created_at.eq.2026-11-29T02:45:48.123456+00:00,order_id.lt." + row.order_id + ")");
});

test("history cursor rejects malformed and injection-shaped values", () => {
  for (const value of ["not-base64!", Buffer.from('{"createdAt":"2026-11-29T00:00:00Z","orderId":"x"}').toString("base64url"),
    Buffer.from('{"createdAt":"2026-11-29T00:00:00Z","orderId":"' + "a".repeat(64) + '","extra":"x"}').toString("base64url")]) {
    assert.throws(() => decodeHistoryCursor(value), { status: 400 });
  }
});

test("history cursor encoder refuses malformed database rows", () => {
  assert.throws(() => encodeHistoryCursor({ created_at: "not-a-date", order_id: "a".repeat(64) }), TypeError);
});
