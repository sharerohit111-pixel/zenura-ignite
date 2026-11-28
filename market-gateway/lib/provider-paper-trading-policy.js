"use strict";

// Broker API access is not itself a licence to redistribute exchange data.
// Providers that require affirmative written approval remain conditional.
const PROVIDER_PAPER_TRADING_POLICY = Object.freeze({
  upstox: Object.freeze({ status: "approval_required", reason: "Upstox API Usage Policy prohibits displaying broker API market data to other users; a separate written distribution right is not presently established." }),
  angelone: Object.freeze({ status: "approval_required", reason: "SmartAPI technical access is documented, but Angel One states its client feed may not be redistributed; written product-specific rights are missing." }),
  fyers: Object.freeze({ status: "approval_required", reason: "FYERS API terms contemplate public/client-facing trading platforms subject to applicable regulatory approvals; written S-TRADE data rights and approvals are not established." }),
  kite: Object.freeze({ status: "prohibited", reason: "Kite Connect terms expressly prohibit using its APIs/live market data for virtual or mock trading apps." }),
  dhan: Object.freeze({ status: "prohibited", reason: "Dhan support states paper trading with virtual funds and live market data is not supported." }),
  licensed_vendor: Object.freeze({ status: "approval_required", reason: "A current contract must expressly grant display, simulator use, user scope, and redistribution rights." }),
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
