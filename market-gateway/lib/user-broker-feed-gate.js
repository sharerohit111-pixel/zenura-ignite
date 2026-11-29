"use strict";

function userBrokerFeedsEnabled(env = process.env) {
  return !!env && typeof env === "object" && env.ENABLE_USER_BROKER_FEEDS === "true";
}

function assertUserBrokerFeedsEnabled(env = process.env) {
  if (!userBrokerFeedsEnabled(env)) {
    throw Object.assign(
      new Error("User broker market feeds are disabled. Set ENABLE_USER_BROKER_FEEDS=true only after the required approvals and deployment checks."),
      { status: 503, code: "user_broker_feeds_disabled" }
    );
  }
  return true;
}

module.exports = { userBrokerFeedsEnabled, assertUserBrokerFeedsEnabled };
