"use strict";

const express = require("express");
const net = require("node:net");
const { encryptUpstoxToken, decryptUpstoxToken } = require("./upstox-token-crypto");
const { nextAngelOneSessionExpiry } = require("./angel-one-smartapi");

const REFRESH_URL = "https://apiconnect.angelone.in/rest/auth/angelbroking/jwt/v1/generateTokens";

function isValidRefreshResponse(payload) {
  const data = payload && payload.data;
  const valid = value => typeof value === "string" && value.length > 0
    && value.length <= 16384 && !/[\x00-\x1f\x7f]/.test(value);
  return payload?.status === true && data && valid(data.jwtToken)
    && valid(data.refreshToken) && valid(data.feedToken);
}

function createAngelOneRefreshRouter({ auth, serviceDb, fetchProvider, readProviderJson,
  encryptionKey, apiKey, clientLocalIp, clientPublicIp, macAddress, sourceId = "WEB", logger = console }) {
  const router = express.Router();
  router.post("/refresh", async (req, res) => {
    let session = null;
    let payload = null;
    try {
      const { user } = await auth(req);
      if (!apiKey || !encryptionKey || net.isIP(clientLocalIp) !== 4 || net.isIP(clientPublicIp) !== 4
        || !/^(?:[0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$/.test(macAddress) || !["WEB", "MOBILE"].includes(sourceId)) {
        return res.status(503).json({ error: "Angel One refresh server configuration is incomplete." });
      }
      const { data: row, error: readError } = await serviceDb.from("broker_connections")
        .select("access_token_ciphertext,token_expires_at,provider_account_ref,connection_status")
        .eq("user_id", user.id).eq("broker_name", "angel_one").maybeSingle();
      if (readError) return res.status(503).json({ error: "Angel One connection could not be read." });
      if (row?.connection_status !== "connected" || !row.access_token_ciphertext || !row.provider_account_ref) {
        return res.status(409).json({ error: "No refreshable Angel One session exists. Reconnect your account." });
      }
      try { session = JSON.parse(decryptUpstoxToken(row.access_token_ciphertext, encryptionKey)); }
      catch (_) { return res.status(409).json({ error: "Stored Angel One session is invalid. Reconnect your account." }); }
      if (!session || typeof session.jwtToken !== "string" || typeof session.refreshToken !== "string"
        || !session.jwtToken || !session.refreshToken) {
        return res.status(409).json({ error: "Angel One refresh credentials are unavailable. Reconnect your account." });
      }
      const expiry = Date.parse(row.token_expires_at || "");
      if (Number.isFinite(expiry) && expiry > Date.now() + 60_000) {
        return res.set("Cache-Control", "no-store").json({ refreshed: false, connected: true, expiresAt: expiry });
      }
      const response = await fetchProvider(REFRESH_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json", Accept: "application/json",
          Authorization: "Bearer " + session.jwtToken,
          "X-UserType": "USER", "X-SourceID": sourceId,
          "X-ClientLocalIP": clientLocalIp, "X-ClientPublicIP": clientPublicIp,
          "X-MACAddress": macAddress, "X-PrivateKey": apiKey
        },
        body: JSON.stringify({ refreshToken: session.refreshToken })
      });
      payload = await readProviderJson(response, { maxBytes: 256 * 1024 });
      if (!response.ok || !isValidRefreshResponse(payload)) {
        logger.warn("Angel One token refresh was rejected:", payload?.errorcode || response.status);
        return res.status(401).json({ error: "Angel One session refresh failed. Reconnect your account." });
      }
      const issuedAt = new Date();
      const nextExpiry = nextAngelOneSessionExpiry(issuedAt.getTime());
      const encryptedBundle = encryptUpstoxToken(JSON.stringify({
        jwtToken: payload.data.jwtToken,
        refreshToken: payload.data.refreshToken,
        feedToken: payload.data.feedToken
      }), encryptionKey);
      // Optimistic compare-and-swap prevents a concurrent refresh from overwriting
      // a newer rotated refresh-token bundle from another gateway instance.
      const { data: savedRow, error: saveError } = await serviceDb.from("broker_connections").update({
        access_token_ciphertext: encryptedBundle,
        token_expires_at: nextExpiry.toISOString(),
        last_refreshed_at: issuedAt.toISOString(),
        connection_status: "connected",
        last_error_code: null,
        updated_at: issuedAt.toISOString()
      }).eq("user_id", user.id).eq("broker_name", "angel_one")
        .eq("access_token_ciphertext", row.access_token_ciphertext)
        .select("user_id").maybeSingle();
      if (saveError) return res.status(503).json({ error: "Refreshed Angel One session could not be saved securely." });
      if (!savedRow) return res.status(409).json({ error: "Angel One session changed during refresh. Check connection status and retry if needed." });
      return res.set("Cache-Control", "no-store").json({
        refreshed: true, connected: true, expiresAt: nextExpiry.getTime()
      });
    } catch (error) {
      logger.error("Angel One token refresh failed:", error.status || "provider_error");
      return res.status(Number.isInteger(error.status) ? error.status : 502)
        .json({ error: "Angel One token refresh could not be completed securely." });
    } finally {
      if (session && typeof session === "object") {
        session.jwtToken = ""; session.refreshToken = ""; session.feedToken = "";
      }
      if (payload?.data && typeof payload.data === "object") {
        payload.data.jwtToken = ""; payload.data.refreshToken = ""; payload.data.feedToken = "";
      }
    }
  });
  return router;
}

module.exports = { REFRESH_URL, createAngelOneRefreshRouter, isValidRefreshResponse };
