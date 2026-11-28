"use strict";

// These adapters deliberately do not interpret trading-order webhooks as account openings.
// Enablement requires a documented provider-authenticated account-opening/referral event
// carrying a correlation key that can be mapped to S-TRADE's opaque click token.
const PROVIDER_EVIDENCE_CAPABILITIES=Object.freeze({
  upstox:Object.freeze({
    status:"unavailable",
    evidence:"Official public material documents order/GTT order webhooks and a partner dashboard, but no public account-opening conversion callback or sub-ID contract.",
    code:"upstox_conversion_evidence_unavailable"
  }),
  fyers:Object.freeze({
    status:"dashboard_only",
    evidence:"Official Refer & Earn dashboard exposes Yet to Open, Account Opened, Traded and Prime Subscribed stages; no public partner API/export callback carrying an external click token is documented.",
    code:"fyers_conversion_dashboard_only"
  }),
  angel_one:Object.freeze({
    status:"dashboard_only",
    evidence:"Official DRA material documents the DRA Dashboard NXT 2.0 and referral terms; no public authenticated conversion webhook/export contract carrying an external click token is documented.",
    code:"angel_one_conversion_dashboard_only"
  })
});

function unavailableAdapter(broker){
  const capability=PROVIDER_EVIDENCE_CAPABILITIES[broker];
  return Object.freeze({
    broker,
    capability,
    async verifyWebhook(){
      const error=new Error(capability.evidence);
      error.status=503;
      error.code=capability.code;
      throw error;
    }
  });
}

function createBrokerConversionAdapters(){
  return Object.freeze({
    upstox:unavailableAdapter("upstox"),
    fyers:unavailableAdapter("fyers"),
    angel_one:unavailableAdapter("angel_one")
  });
}

module.exports={PROVIDER_EVIDENCE_CAPABILITIES,createBrokerConversionAdapters};
