"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { userBrokerFeedsEnabled, assertUserBrokerFeedsEnabled } = require("../lib/user-broker-feed-gate");

test("user broker feeds are disabled by default, including unset and malformed values", () => {
  assert.equal(userBrokerFeedsEnabled({}), false);
  assert.equal(userBrokerFeedsEnabled({ ENABLE_USER_BROKER_FEEDS: undefined }), false);
  assert.equal(userBrokerFeedsEnabled({ ENABLE_USER_BROKER_FEEDS: "TRUE" }), false);
  assert.equal(userBrokerFeedsEnabled({ ENABLE_USER_BROKER_FEEDS: "1" }), false);
  assert.throws(() => assertUserBrokerFeedsEnabled({}), { code: "user_broker_feeds_disabled", status: 503 });
});

test("only the explicit string true enables the user broker feed gate", () => {
  assert.equal(userBrokerFeedsEnabled({ ENABLE_USER_BROKER_FEEDS: "true" }), true);
  assert.equal(assertUserBrokerFeedsEnabled({ ENABLE_USER_BROKER_FEEDS: "true" }), true);
});
