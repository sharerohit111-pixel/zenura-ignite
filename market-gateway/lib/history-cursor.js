"use strict";

const ORDER_ID_PATTERN = /^(?:[a-f0-9]{64}|[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;
const TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

function encodeHistoryCursor(row) {
  if (!row || typeof row.created_at !== "string" || !TIMESTAMP_PATTERN.test(row.created_at)
      || !Number.isFinite(Date.parse(row.created_at))
      || typeof row.order_id !== "string" || !ORDER_ID_PATTERN.test(row.order_id)) {
    throw new TypeError("A valid order row is required to create a history cursor");
  }
  return Buffer.from(JSON.stringify({ createdAt: row.created_at, orderId: row.order_id }), "utf8").toString("base64url");
}

function decodeHistoryCursor(value) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || value.length > 512 || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw Object.assign(new Error("Invalid order history cursor."), { status: 400 });
  }
  let parsed;
  try { parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")); }
  catch { throw Object.assign(new Error("Invalid order history cursor."), { status: 400 }); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)
      || typeof parsed.createdAt !== "string" || !TIMESTAMP_PATTERN.test(parsed.createdAt)
      || !Number.isFinite(Date.parse(parsed.createdAt))
      || typeof parsed.orderId !== "string" || !ORDER_ID_PATTERN.test(parsed.orderId)
      || Object.keys(parsed).some(key => !["createdAt", "orderId"].includes(key))) {
    throw Object.assign(new Error("Invalid order history cursor."), { status: 400 });
  }
  return Object.freeze({ createdAt: parsed.createdAt, orderId: parsed.orderId });
}

function historyCursorFilter(cursor) {
  if (!cursor) return null;
  return "created_at.lt." + cursor.createdAt + ",and(created_at.eq." + cursor.createdAt + ",order_id.lt." + cursor.orderId + ")";
}

module.exports = { encodeHistoryCursor, decodeHistoryCursor, historyCursorFilter };
