"use strict";

const express = require("express");
const crypto = require("node:crypto");
const { URL, URLSearchParams } = require("node:url");

function createUpstoxOAuthRouter({
  auth, serviceDb, clientId, clientSecret, providerRedirectUri, appRedirectUri,
  encryptionKey, fetchProvider, readProviderJson, isUsableCallback,
  isUsableTokenResponse, nextTokenExpiry, encryptToken, sendError,
  logger = console, now = Date.now
}) {
  const router = express.Router();

  router.post("/oauth/start", async (req, res) => {
    try {
      const { user } = await auth(req);
      if (!user.emailConfirmedAt) {
        return res.status(403).json({
          error: "Verify your Supabase email before connecting Upstox.",
          code: "email_not_confirmed"
        });
      }
      if (!clientId || !providerRedirectUri || !appRedirectUri) {
        return res.status(503).json({ error: "Upstox OAuth server configuration is incomplete or invalid." });
      }
      const state = crypto.randomBytes(32).toString("hex");
      const stateHash = crypto.createHash("sha256").update(state).digest("hex");
      const issuedAt = now();
      const expiresAt = new Date(issuedAt + 5 * 60 * 1000).toISOString();
      const { error } = await serviceDb.rpc("begin_upstox_oauth", {
        p_user_id: user.id,
        p_state_hash: stateHash,
        p_expires_at: expiresAt,
        p_now_ms: issuedAt
      });
      if (error) throw Object.assign(new Error("Secure Upstox authorization could not be started."), { status: 503 });
      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: providerRedirectUri,
        response_type: "code",
        state
      });
      return res.set("Cache-Control", "no-store").json({
        authorizationUrl: "https://api.upstox.com/v2/login/authorization/dialog?" + params.toString()
      });
    } catch (error) {
      return sendError(res, error, "Upstox authorization could not be started.");
    }
  });

  router.get("/oauth/callback", async (req, res) => {
    const finish = status => {
      res.set({
        "Cache-Control": "no-store",
        Pragma: "no-cache",
        "Referrer-Policy": "no-referrer"
      });
      const target = new URL(appRedirectUri || "https://zenuraignite.com/markets/stocks/");
      target.searchParams.set("upstox", status);
      return res.redirect(303, target.toString());
    };
    try {
      const { code, state } = req.query;
      if (!isUsableCallback(code, state)) return finish("error");
      if (!clientId || !clientSecret || !providerRedirectUri || !appRedirectUri || !encryptionKey) {
        return finish("error");
      }
      const stateHash = crypto.createHash("sha256").update(state).digest("hex");
      const { data: stateData, error: stateError } = await serviceDb.rpc("consume_upstox_oauth_state", {
        p_state_hash: stateHash,
        p_now_ms: now()
      });
      if (stateError || !stateData?.user_id) return finish("error");

      const tokenResponse = await fetchProvider("https://api.upstox.com/v2/login/authorization/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: new URLSearchParams({
          code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: providerRedirectUri,
          grant_type: "authorization_code"
        })
      });
      let tokenPayload = null;
      try {
        tokenPayload = await readProviderJson(tokenResponse);
        if (!tokenResponse.ok || !isUsableTokenResponse(tokenPayload)) return finish("error");
        const issuedAt = new Date(now());
        const expiresAt = new Date(nextTokenExpiry(issuedAt.getTime()));
        const scopes = Array.isArray(tokenPayload.scope)
          ? tokenPayload.scope.filter(value => typeof value === "string").slice(0, 30) : [];
        const { data: saved, error: saveError } = await serviceDb.rpc("save_upstox_connection", {
          p_user_id: stateData.user_id,
          p_generation: stateData.connection_generation,
          p_token_ciphertext: encryptToken(tokenPayload.access_token, encryptionKey),
          p_token_type: tokenPayload.token_type || "Bearer",
          p_token_expires_at: expiresAt.toISOString(),
          p_token_issued_at: issuedAt.toISOString(),
          p_scopes: scopes,
          p_now_ms: issuedAt.getTime()
        });
        if (saveError || saved !== true) return finish("error");
        return finish("connected");
      } finally {
        if (tokenPayload && typeof tokenPayload === "object") tokenPayload.access_token = "";
      }
    } catch (error) {
      logger.error("Supabase Upstox callback failed:", error.message);
      return finish("error");
    }
  });

  return router;
}

module.exports = { createUpstoxOAuthRouter };
