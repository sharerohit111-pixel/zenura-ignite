"use strict";

// Public S-TRADE paper trading is a third-party display/simulation use.
// Current official provider terms do not authorize that use. Do not infer
// permission from free API access, user credentials, or caller-supplied flags.
const PROVIDER_PAPER_TRADING_POLICY = Object.freeze({
  upstox: Object.freeze({ status: "prohibited", reason: "Upstox API Usage Policy prohibits displaying API market data to other users and expressly disallows educational/paper-trading platforms from showing it. The policy says Upstox does not offer redistribution arrangements." }),
  fyers: Object.freeze({ status: "prohibited", reason: "FYERS API Terms §11 expressly prohibit using exchange data for paper trading, gaming and virtual trading; §12 requires prior written consent for public display, redistribution and cached copies. No applicable written exception is evidenced for S-TRADE." }),
  angelone: Object.freeze({ status: "prohibited", reason: "Angel One SmartAPI FAQ establishes technical/free API access only. SmartAPI moderator guidance expressly says client price feeds cannot be further redistributed. No written S-TRADE exception is evidenced." }),
  kite: Object.freeze({ status: "prohibited", reason: "Kite Connect terms expressly prohibit using its APIs/live market data for virtual or mock trading apps." }),
  dhan: Object.freeze({ status: "prohibited", reason: "Dhan support states paper trading with virtual funds and live market data is not supported." }),
  licensed_vendor: Object.freeze({ status: "approval_required", reason: "A current exchange-authorized vendor contract must expressly grant display, simulator use, user scope, redistribution, retention and attribution rights, plus separate regulatory clearance." }),
});

function providerPaperTradingPolicy(providerId) {
  if (typeof providerId !== "string" || !/^[a-z][a-z0-9_-]{1,39}$/.test(providerId)) throw new TypeError("Market-data provider id is invalid.");
  return PROVIDER_PAPER_TRADING_POLICY[providerId] ||
    (providerId.startsWith("vendor-") ? PROVIDER_PAPER_TRADING_POLICY.licensed_vendor :
      Object.freeze({ status: "unreviewed", reason: "Provider-specific API terms and market-data rights have not been reviewed." }));
}

function hasPaperTradingMarketDataRights(providerId, entitlement) {
  if (providerPaperTradingPolicy(providerId).status !== "approval_required" || !entitlement || typeof entitlement !== "object") return false;
  return entitlement.approved === true && entitlement.paperTradingAllowed === true &&
    entitlement.redistributionAllowed === true &&
    typeof entitlement.reference === "string" && entitlement.reference.trim().length > 0 &&
    typeof entitlement.rightsApprovalReference === "string" && entitlement.rightsApprovalReference.trim().length > 0 &&
    typeof entitlement.regulatoryApprovalReference === "string" && entitlement.regulatoryApprovalReference.trim().length > 0;
}
module.exports = { PROVIDER_PAPER_TRADING_POLICY, providerPaperTradingPolicy, hasPaperTradingMarketDataRights };
