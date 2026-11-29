"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { marketDataRightsApproval, assertMarketDataRightsApproved } = require("../lib/market-data-rights-gate");
const { providerPaperTradingPolicy, hasPaperTradingMarketDataRights } = require("../lib/provider-paper-trading-policy");

const validRights = {
  MARKET_DATA_RIGHTS_APPROVED: "true",
  MARKET_DATA_RIGHTS_REFERENCE: "SIGNED-PROVIDER-AGREEMENT-REF",
  MARKET_DATA_REGULATORY_APPROVED: "true",
  MARKET_DATA_REGULATORY_REFERENCE: "SIGNED-COUNSEL-CLEARANCE-REF",
};

test("live, delayed, snapshot, EOD and historical exchange prices never bypass the two approval gates", () => {
  const feedModes = ["live","realtime","snapshot","delayed","delayed_15m","delayed_30d","end_of_day","historical","derived","educational","nism_simulation_lab"];
  for (const mode of feedModes) {
    const env = { MARKET_DATA_FEED_MODE: mode, MARKET_DATA_EDUCATIONAL_LAG_DAYS: "30", MARKET_DATA_NISM_SIMULATION_LAB: "true" };
    assert.equal(marketDataRightsApproval(env), null, mode);
    assert.throws(() => assertMarketDataRightsApproved(env), { code: "market_data_rights_not_approved", status: 503 }, mode);
  }
});
test("a 30-day educational lag or NISM label is not a substitute for provider rights and regulatory clearance", () => {
  const partial = { ...validRights, MARKET_DATA_RIGHTS_APPROVED: "false", MARKET_DATA_EDUCATIONAL_LAG_DAYS: "30", MARKET_DATA_NISM_SIMULATION_LAB: "true" };
  assert.equal(marketDataRightsApproval(partial), null);
  assert.throws(() => assertMarketDataRightsApproved(partial), { code: "market_data_rights_not_approved", status: 503 });
  assert.equal(marketDataRightsApproval({ ...validRights, MARKET_DATA_REGULATORY_APPROVED: "false" }), null);
});
test("synthetic labels cannot turn an exchange/provider source into an approved source", () => {
  for (const sourceType of ["synthetic","simulated","paper","mock"]) {
    const env = { ...validRights, MARKET_DATA_SOURCE_TYPE: sourceType, MARKET_DATA_PROVIDER: "upstox", MARKET_DATA_FEED_MODE: sourceType, MARKET_DATA_RIGHTS_APPROVED: "false" };
    assert.equal(marketDataRightsApproval(env), null, sourceType);
  }
});
test("published prohibitions cannot be overridden by entitlement claims or global approval flags", () => {
  const entitlement = { approved:true,paperTradingAllowed:true,redistributionAllowed:true,reference:"account-entitlement",rightsApprovalReference:"signed-rights",regulatoryApprovalReference:"counsel-clearance" };
  for (const id of ["upstox","fyers","angelone","kite","dhan","unknown-provider"]) {
    assert.notEqual(providerPaperTradingPolicy(id).status,"approval_required",id);
    assert.equal(hasPaperTradingMarketDataRights(id,entitlement),false,id);
  }
});
test("only reviewed licensed vendors require all independent documentary entitlements", () => {
  const id="vendor-authorized-example";
  const complete = { approved:true,paperTradingAllowed:true,redistributionAllowed:true,reference:"account-entitlement",rightsApprovalReference:"signed-rights",regulatoryApprovalReference:"counsel-clearance" };
  assert.equal(hasPaperTradingMarketDataRights(id,complete),true);
  for (const key of ["approved","paperTradingAllowed","redistributionAllowed","reference","rightsApprovalReference","regulatoryApprovalReference"]) {
    const incomplete = { ...complete }; delete incomplete[key];
    assert.equal(hasPaperTradingMarketDataRights(id,incomplete),false,key);
  }
});
test("a complete global rights gate accepts only explicit true flags and bounded references", () => {
  assert.deepEqual(marketDataRightsApproval(validRights),{rightsReference:validRights.MARKET_DATA_RIGHTS_REFERENCE,regulatoryReference:validRights.MARKET_DATA_REGULATORY_REFERENCE});
  for (const [key,value] of [["MARKET_DATA_RIGHTS_APPROVED","TRUE"],["MARKET_DATA_RIGHTS_REFERENCE"," "],["MARKET_DATA_RIGHTS_REFERENCE","x".repeat(301)],["MARKET_DATA_REGULATORY_APPROVED","1"],["MARKET_DATA_REGULATORY_REFERENCE",""],["MARKET_DATA_REGULATORY_REFERENCE","x".repeat(301)]]) assert.equal(marketDataRightsApproval({...validRights,[key]:value}),null,key);
});
