"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { createFyersOAuthRouter } = require("../lib/fyers-oauth");
const { createAngelOneRouter } = require("../lib/angel-one-smartapi");
const { encryptUpstoxToken, decryptUpstoxToken } = require("../lib/upstox-token-crypto");

const KEY = crypto.randomBytes(32).toString("base64");

function response() {
  return {
    statusCode: 200, headers: {}, body: null, redirectStatus: null, redirectUrl: null,
    status(code) { this.statusCode = code; return this; },
    set(name, value) {
      if (typeof name === "object") Object.assign(this.headers, name);
      else this.headers[name] = value;
      return this;
    },
    json(value) { this.body = value; return this; },
    redirect(code, url) { this.redirectStatus = code; this.redirectUrl = url; return this; }
  };
}

function routeHandler(router, method, routePath) {
  const layer = router.stack.find(item => item.route
    && item.route.path === routePath && item.route.methods[method]);
  assert.ok(layer, method.toUpperCase() + " " + routePath + " route exists");
  return layer.route.stack[0].handle;
}

function fyersHarness({ consume = { data: [{ user_id: "user-1" }], error: null },
  providerError = null, tokenPayload = { s: "ok", code: 200, access_token: "fyers-secret-token", refresh_token: "fyers-refresh-secret" },
  saveError = null, encryptionKey = KEY } = {}) {
  const calls = { rpc: [], fetch: [], upsert: [] };
  const serviceDb = {
    async rpc(name, args) {
      calls.rpc.push({ name, args });
      return consume;
    },
    from(table) {
      assert.equal(table, "broker_connections");
      return { upsert: async (row, options) => {
        calls.upsert.push({ row, options });
        return { error: saveError };
      }};
    }
  };
  const router = createFyersOAuthRouter({
    auth: async () => ({ user: { id: "user-1", emailConfirmedAt: "2026-01-01" } }),
    serviceDb,
    fetchProvider: async (url, options) => {
      calls.fetch.push({ url, options });
      if (providerError) throw providerError;
      return { ok: true };
    },
    readProviderJson: async () => tokenPayload,
    appRedirectUri: "https://app.example/markets/stocks/",
    clientId: "client-id", clientSecret: "client-secret",
    redirectUri: "https://gateway.example/fyers/oauth/callback",
    encryptionKey,
    logger: { error() {} }
  });
  return { router, calls, tokenPayload };
}

test("FYERS callback rejects malformed and replayed state before provider exchange", async () => {
  const h = fyersHarness({ consume: { data: [], error: null } });
  const handler = routeHandler(h.router, "get", "/oauth/callback");
  const malformed = response();
  await handler({ query: { auth_code: "code", state: "not-a-state" } }, malformed);
  assert.equal(malformed.redirectStatus, 303);
  assert.equal(new URL(malformed.redirectUrl).searchParams.get("fyers"), "error");
  assert.equal(h.calls.rpc.length, 0);
  const replay = response();
  await handler({ query: { auth_code: "code", state: "a".repeat(64) } }, replay);
  assert.equal(new URL(replay.redirectUrl).searchParams.get("fyers"), "error");
  assert.equal(h.calls.rpc.length, 1);
  assert.equal(h.calls.fetch.length, 0);
});

test("FYERS callback fails closed when state storage fails or provider exchange throws", async () => {
  const stateFailure = fyersHarness({ consume: { data: null, error: { code: "DB_DOWN" } } });
  const handler = routeHandler(stateFailure.router, "get", "/oauth/callback");
  const stateRes = response();
  await handler({ query: { auth_code: "code", state: "b".repeat(64) } }, stateRes);
  assert.equal(new URL(stateRes.redirectUrl).searchParams.get("fyers"), "error");
  assert.equal(stateFailure.calls.fetch.length, 0);

  const providerFailure = fyersHarness({ providerError: new Error("network failure") });
  const providerHandler = routeHandler(providerFailure.router, "get", "/oauth/callback");
  const providerRes = response();
  await providerHandler({ query: { auth_code: "code", state: "c".repeat(64) } }, providerRes);
  assert.equal(new URL(providerRes.redirectUrl).searchParams.get("fyers"), "error");
  assert.equal(providerFailure.calls.fetch.length, 1);
  assert.equal(providerFailure.calls.upsert.length, 0);
});

test("FYERS callback scrubs invalid token-like payloads and reports persistence failures", async () => {
  const invalidPayload = { s: "error", code: 401, access_token: "unexpected-secret", refresh_token: "unexpected-refresh-secret" };
  const invalid = fyersHarness({ tokenPayload: invalidPayload });
  const handler = routeHandler(invalid.router, "get", "/oauth/callback");
  const invalidRes = response();
  await handler({ query: { auth_code: "code", state: "d".repeat(64) } }, invalidRes);
  assert.equal(invalidPayload.access_token, "");
  assert.equal(invalidPayload.refresh_token, "");
  assert.equal(new URL(invalidRes.redirectUrl).searchParams.get("fyers"), "error");
  assert.equal(invalid.calls.upsert.length, 0);

  const persistence = fyersHarness({ saveError: { code: "WRITE_FAILED" } });
  const persistenceHandler = routeHandler(persistence.router, "get", "/oauth/callback");
  const persistenceRes = response();
  await persistenceHandler({ query: { auth_code: "code", state: "e".repeat(64) } }, persistenceRes);
  assert.equal(new URL(persistenceRes.redirectUrl).searchParams.get("fyers"), "error");
  assert.equal(persistence.calls.upsert.length, 1);
  assert.notEqual(persistence.calls.upsert[0].row.access_token_ciphertext, "fyers-secret-token");
});

test("FYERS callback stores only encrypted token material on successful exchange", async () => {
  const h = fyersHarness();
  const handler = routeHandler(h.router, "get", "/oauth/callback");
  const res = response();
  await handler({ query: { auth_code: "valid-code", state: "f".repeat(64) } }, res);
  assert.equal(new URL(res.redirectUrl).searchParams.get("fyers"), "connected");
  assert.equal(h.calls.rpc[0].name, "consume_broker_oauth_state");
  assert.equal(h.calls.rpc[0].args.p_broker_name, "fyers");
  assert.equal(h.calls.upsert.length, 1);
  assert.equal(h.calls.upsert[0].row.user_id, "user-1");
  assert.equal(h.calls.upsert[0].row.broker_name, "fyers");
  assert.notEqual(h.calls.upsert[0].row.access_token_ciphertext, "fyers-secret-token");
  assert.notEqual(h.calls.upsert[0].row.refresh_token_ciphertext, "fyers-refresh-secret");
  assert.equal(decryptUpstoxToken(h.calls.upsert[0].row.access_token_ciphertext, KEY), "fyers-secret-token");
  assert.equal(decryptUpstoxToken(h.calls.upsert[0].row.refresh_token_ciphertext, KEY), "fyers-refresh-secret");
  assert.equal(h.tokenPayload.access_token, "");
  assert.equal(h.tokenPayload.refresh_token, "");
});

function angelDeleteHarness({ clearError = null, logoutError = null, invalidEnvelope = false } = {}) {
  const calls = [];
  const envelope = encryptUpstoxToken(JSON.stringify({
    jwtToken: "angel-jwt", refreshToken: "angel-refresh", feedToken: "angel-feed"
  }), KEY);
  const row = { access_token_ciphertext: invalidEnvelope ? { v: 1, iv: "bad", tag: "bad", data: "bad" } : envelope, provider_account_ref: "AB1234" };
  const serviceDb = {
    from(table) {
      assert.equal(table, "broker_connections");
      const builder = {
        select() { calls.push("select"); return this; },
        update(value) { calls.push({ update: value }); return this; },
        eq(field, value) { calls.push({ eq: [field, value] }); return this; },
        async maybeSingle() { return { data: row, error: null }; },
        then(resolve, reject) { return Promise.resolve({ error: clearError }).then(resolve, reject); }
      };
      return builder;
    }
  };
  const router = createAngelOneRouter({
    auth: async () => ({ user: { id: "user-1", emailConfirmedAt: "2026-01-01" } }),
    serviceDb,
    fetchProvider: async (url, options) => {
      calls.push({ fetch: url, options });
      if (logoutError) throw logoutError;
      return { ok: true };
    },
    readProviderJson: async () => ({ status: true }),
    encryptionKey: KEY, apiKey: "api-key", clientLocalIp: "192.0.2.1",
    clientPublicIp: "198.51.100.1", macAddress: "AA:BB:CC:DD:EE:FF",
    sourceId: "WEB", logger: { error() {} }
  });
  return { router, calls };
}

test("Angel One disconnect clears local encrypted credentials before provider logout", async () => {
  const h = angelDeleteHarness();
  const handler = routeHandler(h.router, "delete", "/connection");
  const res = response();
  await handler({}, res);
  assert.equal(res.body.disconnected, true);
  assert.equal(res.body.providerRevocation, "confirmed");
  const updateIndex = h.calls.findIndex(x => x && x.update);
  const fetchIndex = h.calls.findIndex(x => x && x.fetch);
  assert.ok(updateIndex >= 0 && fetchIndex > updateIndex);
  const update = h.calls[updateIndex].update;
  assert.equal(update.connection_status, "disconnected");
  assert.equal(update.access_token_ciphertext, null);
  assert.ok(h.calls.some(x => x && x.eq?.[0] === "user_id" && x.eq[1] === "user-1"));
  assert.ok(h.calls.some(x => x && x.eq?.[0] === "broker_name" && x.eq[1] === "angel_one"));
  const logout = h.calls[fetchIndex];
  assert.equal(logout.options.headers.Authorization, "Bearer angel-jwt");
  assert.equal(logout.options.headers["x-feed-token"], "angel-feed");
});

test("Angel One disconnect does not call provider logout if local credential clearing fails", async () => {
  const h = angelDeleteHarness({ clearError: { code: "DB_WRITE_FAILED" } });
  const handler = routeHandler(h.router, "delete", "/connection");
  const res = response();
  await handler({}, res);
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.disconnected, undefined);
  assert.equal(h.calls.some(x => x && x.fetch), false);
});

test("Angel One disconnect retains local disconnection when provider logout is unavailable", async () => {
  const h = angelDeleteHarness({ logoutError: new Error("provider offline") });
  const handler = routeHandler(h.router, "delete", "/connection");
  const res = response();
  await handler({}, res);
  assert.equal(res.body.disconnected, true);
  assert.equal(res.body.providerRevocation, "unconfirmed");
  assert.ok(h.calls.some(x => x && x.update));
});


test("Angel One disconnect safely clears an unreadable local token envelope without provider logout", async () => {
  const h = angelDeleteHarness({ invalidEnvelope: true });
  const handler = routeHandler(h.router, "delete", "/connection");
  const res = response();
  await handler({}, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.disconnected, true);
  assert.equal(res.body.providerRevocation, "not_attempted");
  assert.ok(h.calls.some(x => x && x.update), "local encrypted credentials are still cleared");
  assert.equal(h.calls.some(x => x && x.fetch), false, "unreadable credentials must never reach provider logout");
  assert.doesNotMatch(JSON.stringify(res.body), /angel-jwt|angel-refresh|angel-feed/);
});


function fyersStartHarness({ authError = null, user = { id: "user-1", emailConfirmedAt: "2026-01-01" },
  config = {}, rpcError = null, statusRow = null, statusError = null } = {}) {
  const calls = [];
  const serviceDb = {
    async rpc(name, args) {
      calls.push({ rpc: name, args });
      return { data: null, error: rpcError };
    },
    from(table) {
      assert.equal(table, "broker_connections");
      const builder = {
        select(columns) { calls.push({ select: columns }); return this; },
        eq(field, value) { calls.push({ eq: [field, value] }); return this; },
        async maybeSingle() { return { data: statusRow, error: statusError }; }
      };
      return builder;
    }
  };
  const router = createFyersOAuthRouter({
    auth: async () => {
      if (authError) throw authError;
      return { user };
    },
    serviceDb, fetchProvider: async () => { throw new Error("unexpected provider request"); },
    readProviderJson: async () => ({}),
    appRedirectUri: "https://app.example/markets/stocks/",
    clientId: "client-id", clientSecret: "client-secret",
    redirectUri: "https://gateway.example/fyers/oauth/callback",
    encryptionKey: KEY, logger: { error() {} }, ...config
  });
  return { router, calls };
}

test("FYERS OAuth start enforces authenticated confirmed users and complete configuration", async () => {
  const unauth = fyersStartHarness({ authError: new Error("not signed in") });
  const unauthRes = response();
  await routeHandler(unauth.router, "post", "/oauth/start")({ body: {} }, unauthRes);
  assert.equal(unauthRes.statusCode, 500);
  assert.equal(unauth.calls.length, 0);

  const unconfirmed = fyersStartHarness({ user: { id: "user-1", emailConfirmedAt: null } });
  const unconfirmedRes = response();
  await routeHandler(unconfirmed.router, "post", "/oauth/start")({ body: {} }, unconfirmedRes);
  assert.equal(unconfirmedRes.statusCode, 403);
  assert.equal(unconfirmedRes.body.code, "email_not_confirmed");
  assert.equal(unconfirmed.calls.length, 0);

  const incomplete = fyersStartHarness({ config: { clientSecret: "" } });
  const incompleteRes = response();
  await routeHandler(incomplete.router, "post", "/oauth/start")({ body: {} }, incompleteRes);
  assert.equal(incompleteRes.statusCode, 503);
  assert.equal(incomplete.calls.length, 0);
});

test("FYERS OAuth start fails closed when durable state creation fails", async () => {
  const h = fyersStartHarness({ rpcError: { code: "DB_UNAVAILABLE" } });
  const res = response();
  await routeHandler(h.router, "post", "/oauth/start")({ body: {} }, res);
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.authorizationUrl, undefined);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].rpc, "begin_broker_oauth_state");
  assert.equal(h.calls[0].args.p_broker_name, "fyers");
});

test("FYERS connection status scopes database reads to the authenticated owner and broker", async () => {
  const h = fyersStartHarness({
    statusRow: { connection_status: "connected", token_expires_at: "2099-01-01T00:00:00.000Z", last_authenticated_at: "2026-11-28T00:00:00.000Z" }
  });
  const res = response();
  await routeHandler(h.router, "get", "/connection")({}, res);
  assert.equal(res.body.connected, true);
  assert.ok(h.calls.some(x => x.eq?.[0] === "user_id" && x.eq[1] === "user-1"));
  assert.ok(h.calls.some(x => x.eq?.[0] === "broker_name" && x.eq[1] === "fyers"));
  assert.equal(res.body.accessToken, undefined);
  assert.equal(res.headers["Cache-Control"], "private, no-store");
});

test("FYERS connection status reports database errors without exposing credentials", async () => {
  const h = fyersStartHarness({ statusError: { code: "DB_READ_FAILED" } });
  const res = response();
  await routeHandler(h.router, "get", "/connection")({}, res);
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.connected, undefined);
  assert.doesNotMatch(JSON.stringify(res.body), /token|secret/i);
});

function angelStatusHarness({ authError = null, row = null, dbError = null } = {}) {
  const calls = [];
  const serviceDb = {
    from(table) {
      assert.equal(table, "broker_connections");
      const builder = {
        select(columns) { calls.push({ select: columns }); return this; },
        eq(field, value) { calls.push({ eq: [field, value] }); return this; },
        async maybeSingle() { return { data: row, error: dbError }; }
      };
      return builder;
    }
  };
  const router = createAngelOneRouter({
    auth: async () => {
      if (authError) throw authError;
      return { user: { id: "user-2", emailConfirmedAt: "2026-01-01" } };
    },
    serviceDb, fetchProvider: async () => { throw new Error("unexpected provider request"); },
    readProviderJson: async () => ({}), encryptionKey: KEY,
    apiKey: "api-key", clientLocalIp: "192.0.2.1", clientPublicIp: "198.51.100.1",
    macAddress: "AA:BB:CC:DD:EE:FF", sourceId: "WEB", logger: { error() {} }
  });
  return { router, calls };
}

test("Angel One connection status scopes reads by authenticated user and hides expired account identity", async () => {
  const h = angelStatusHarness({
    row: { connection_status: "connected", token_expires_at: "2000-01-01T00:00:00.000Z", last_authenticated_at: "2026-11-28T00:00:00.000Z", provider_account_ref: "PRIVATE123" }
  });
  const res = response();
  await routeHandler(h.router, "get", "/connection")({}, res);
  assert.equal(res.body.connected, false);
  assert.equal(res.body.status, "connected");
  assert.equal(res.body.expiresAt, null);
  assert.equal(res.body.account, null);
  assert.ok(h.calls.some(x => x.eq?.[0] === "user_id" && x.eq[1] === "user-2"));
  assert.ok(h.calls.some(x => x.eq?.[0] === "broker_name" && x.eq[1] === "angel_one"));
  assert.doesNotMatch(JSON.stringify(res.body), /PRIVATE123|jwtToken|refreshToken|feedToken/);
  assert.equal(res.headers["Cache-Control"], "private, no-store");
});

test("Angel One connection status fails closed for auth and database errors", async () => {
  const unauth = angelStatusHarness({ authError: new Error("not signed in") });
  const unauthRes = response();
  await routeHandler(unauth.router, "get", "/connection")({}, unauthRes);
  assert.equal(unauthRes.statusCode, 500);
  assert.equal(unauth.calls.length, 0);

  const dbFailure = angelStatusHarness({ dbError: { code: "DB_READ_FAILED" } });
  const dbRes = response();
  await routeHandler(dbFailure.router, "get", "/connection")({}, dbRes);
  assert.equal(dbRes.statusCode, 503);
  assert.equal(dbRes.body.connected, undefined);
});


function fyersDisconnectHarness({ authError = null, updateError = null } = {}) {
  const calls = [];
  const serviceDb = {
    from(table) {
      assert.equal(table, "broker_connections");
      const builder = {
        update(value) { calls.push({ update: value }); return this; },
        eq(field, value) { calls.push({ eq: [field, value] }); return this; },
        then(resolve, reject) { return Promise.resolve({ error: updateError }).then(resolve, reject); }
      };
      return builder;
    }
  };
  const router = createFyersOAuthRouter({
    auth: async () => {
      if (authError) throw authError;
      return { user: { id: "user-3", emailConfirmedAt: "2026-01-01" } };
    },
    serviceDb, fetchProvider: async () => { throw new Error("unexpected provider request"); },
    readProviderJson: async () => ({}), appRedirectUri: "https://app.example/",
    clientId: "client-id", clientSecret: "client-secret",
    redirectUri: "https://gateway.example/fyers/oauth/callback",
    encryptionKey: KEY, logger: { error() {} }
  });
  return { router, calls };
}

test("FYERS disconnect clears only the authenticated user's FYERS token row", async () => {
  const h = fyersDisconnectHarness();
  const res = response();
  await routeHandler(h.router, "delete", "/connection")({}, res);
  assert.equal(res.body.disconnected, true);
  assert.ok(h.calls.some(x => x.eq?.[0] === "user_id" && x.eq[1] === "user-3"));
  assert.ok(h.calls.some(x => x.eq?.[0] === "broker_name" && x.eq[1] === "fyers"));
  const update = h.calls.find(x => x.update).update;
  assert.equal(update.connection_status, "disconnected");
  assert.equal(update.access_token_ciphertext, null);
  assert.equal(update.refresh_token_ciphertext, null);
  assert.equal(res.headers["Cache-Control"], "no-store");
});

test("FYERS disconnect fails closed on auth or database update failure", async () => {
  const authFailure = fyersDisconnectHarness({ authError: new Error("not signed in") });
  const authRes = response();
  await routeHandler(authFailure.router, "delete", "/connection")({}, authRes);
  assert.equal(authRes.statusCode, 500);
  assert.equal(authFailure.calls.length, 0);

  const dbFailure = fyersDisconnectHarness({ updateError: { code: "WRITE_FAILED" } });
  const dbRes = response();
  await routeHandler(dbFailure.router, "delete", "/connection")({}, dbRes);
  assert.equal(dbRes.statusCode, 503);
  assert.equal(dbRes.body.disconnected, undefined);
});

function angelLoginHarness({ authError = null, user = { id: "user-4", emailConfirmedAt: "2026-01-01" },
  rate = { allowed: true }, rateError = null, providerResponse = { ok: true },
  payload = { status: true, data: { jwtToken: "jwt-secret", refreshToken: "refresh-secret", feedToken: "feed-secret" } },
  saveError = null } = {}) {
  const calls = { rpc: [], fetch: [], upsert: [] };
  const serviceDb = {
    async rpc(name, args) {
      calls.rpc.push({ name, args });
      return { data: rate, error: rateError };
    },
    from(table) {
      assert.equal(table, "broker_connections");
      return { upsert: async (row, options) => {
        calls.upsert.push({ row, options });
        return { error: saveError };
      }};
    }
  };
  const router = createAngelOneRouter({
    auth: async () => {
      if (authError) throw authError;
      return { user };
    },
    serviceDb,
    fetchProvider: async (url, options) => {
      calls.fetch.push({ url, options });
      return providerResponse;
    },
    readProviderJson: async () => payload,
    encryptionKey: KEY, apiKey: "api-key", clientLocalIp: "192.0.2.1",
    clientPublicIp: "198.51.100.1", macAddress: "AA:BB:CC:DD:EE:FF",
    sourceId: "WEB", logger: { error() {} }
  });
  return { router, calls, payload };
}

function angelRequestBody() {
  return { clientcode: "AB1234", pin: "1234", totp: "654321" };
}

test("Angel One login scrubs PIN and TOTP before authentication and on early rejection", async () => {
  const authFailure = angelLoginHarness({ authError: new Error("not signed in") });
  const authBody = angelRequestBody(), authRes = response();
  await routeHandler(authFailure.router, "post", "/session")({ body: authBody }, authRes);
  assert.equal(authRes.statusCode, 502);
  assert.equal(authBody.pin, "");
  assert.equal(authBody.totp, "");

  const unconfirmed = angelLoginHarness({ user: { id: "user-4", emailConfirmedAt: null } });
  const unconfirmedBody = angelRequestBody(), unconfirmedRes = response();
  await routeHandler(unconfirmed.router, "post", "/session")({ body: unconfirmedBody }, unconfirmedRes);
  assert.equal(unconfirmedRes.statusCode, 403);
  assert.equal(unconfirmedBody.pin, "");
  assert.equal(unconfirmedBody.totp, "");
  assert.equal(unconfirmed.calls.rpc.length, 0);
});

test("Angel One login rate limiter failures and denials prevent provider authentication", async () => {
  const unavailable = angelLoginHarness({ rateError: { code: "DB_DOWN" }, rate: null });
  const unavailableBody = angelRequestBody(), unavailableRes = response();
  await routeHandler(unavailable.router, "post", "/session")({ body: unavailableBody }, unavailableRes);
  assert.equal(unavailableRes.statusCode, 503);
  assert.equal(unavailable.calls.fetch.length, 0);
  assert.equal(unavailableBody.pin, "");
  assert.equal(unavailableBody.totp, "");

  const limited = angelLoginHarness({ rate: { allowed: false, retry_after_seconds: 60 } });
  const limitedBody = angelRequestBody(), limitedRes = response();
  await routeHandler(limited.router, "post", "/session")({ body: limitedBody }, limitedRes);
  assert.equal(limitedRes.statusCode, 429);
  assert.equal(limitedRes.headers["Retry-After"], "60");
  assert.equal(limited.calls.fetch.length, 0);
  assert.equal(limitedBody.pin, "");
  assert.equal(limitedBody.totp, "");
});

test("Angel One successful login stores encrypted tokens only and scrubs provider payload", async () => {
  const h = angelLoginHarness();
  const body = angelRequestBody(), res = response();
  await routeHandler(h.router, "post", "/session")({ body }, res);
  assert.equal(res.body.connected, true);
  assert.equal(body.pin, "");
  assert.equal(body.totp, "");
  assert.equal(h.calls.rpc[0].name, "reserve_angel_one_login_attempt");
  assert.equal(h.calls.fetch.length, 1);
  assert.equal(h.calls.upsert.length, 1);
  assert.equal(h.calls.upsert[0].row.user_id, "user-4");
  assert.equal(h.calls.upsert[0].row.broker_name, "angel_one");
  assert.notEqual(h.calls.upsert[0].row.access_token_ciphertext, "jwt-secret");
  assert.equal(h.payload.data.jwtToken, "");
  assert.equal(h.payload.data.refreshToken, "");
  assert.equal(h.payload.data.feedToken, "");
  assert.doesNotMatch(JSON.stringify(res.body), /jwt-secret|refresh-secret|feed-secret/);
});

test("Angel One invalid provider login response is scrubbed and never persisted", async () => {
  const payload = { status: false, data: { jwtToken: "bad-jwt", refreshToken: "bad-refresh", feedToken: "bad-feed" } };
  const h = angelLoginHarness({ payload });
  const body = angelRequestBody(), res = response();
  await routeHandler(h.router, "post", "/session")({ body }, res);
  assert.equal(res.statusCode, 401);
  assert.equal(h.calls.upsert.length, 0);
  assert.equal(payload.data.jwtToken, "");
  assert.equal(payload.data.refreshToken, "");
  assert.equal(payload.data.feedToken, "");
  assert.equal(body.pin, "");
  assert.equal(body.totp, "");
});


test("Angel One login scrubs credentials after provider network and secure-save failures", async () => {
  const networkRouter = createAngelOneRouter({
    auth: async () => ({ user: { id: "user-4", emailConfirmedAt: "2026-01-01" } }),
    serviceDb: {
      async rpc() { return { data: { allowed: true }, error: null }; },
      from() { throw new Error("unexpected database write"); }
    },
    fetchProvider: async () => { throw new Error("provider unavailable"); },
    readProviderJson: async () => ({}), encryptionKey: KEY, apiKey: "api-key",
    clientLocalIp: "192.0.2.1", clientPublicIp: "198.51.100.1",
    macAddress: "AA:BB:CC:DD:EE:FF", sourceId: "WEB", logger: { error() {} }
  });
  const networkBody = angelRequestBody(), networkRes = response();
  await routeHandler(networkRouter, "post", "/session")({ body: networkBody }, networkRes);
  assert.equal(networkRes.statusCode, 502);
  assert.equal(networkBody.pin, "");
  assert.equal(networkBody.totp, "");

  const persistence = angelLoginHarness({ saveError: { code: "WRITE_FAILED" } });
  const persistenceBody = angelRequestBody(), persistenceRes = response();
  await routeHandler(persistence.router, "post", "/session")({ body: persistenceBody }, persistenceRes);
  assert.equal(persistenceRes.statusCode, 503);
  assert.equal(persistence.calls.upsert.length, 1);
  assert.equal(persistenceBody.pin, "");
  assert.equal(persistenceBody.totp, "");
  assert.equal(persistence.payload.data.jwtToken, "");
  assert.equal(persistence.payload.data.refreshToken, "");
  assert.equal(persistence.payload.data.feedToken, "");
  assert.doesNotMatch(JSON.stringify(persistenceRes.body), /jwt-secret|refresh-secret|feed-secret/);
});


test("FYERS OAuth start stores only a SHA-256 state hash and returns the matching provider state", async () => {
  const h = fyersStartHarness();
  const res = response();
  await routeHandler(h.router, "post", "/oauth/start")({ body: {} }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].rpc, "begin_broker_oauth_state");
  const { p_state_hash: storedHash, p_expires_at: expiresAt, p_user_id: owner } = h.calls[0].args;
  const authorizationUrl = new URL(res.body.authorizationUrl);
  const state = authorizationUrl.searchParams.get("state");
  assert.match(state, /^[a-f0-9]{64}$/);
  assert.equal(storedHash, crypto.createHash("sha256").update(state).digest("hex"));
  assert.notEqual(storedHash, state);
  assert.equal(owner, "user-1");
  assert.equal(h.calls[0].args.p_broker_name, "fyers");
  assert.ok(Date.parse(expiresAt) > Date.now());
  assert.ok(Date.parse(expiresAt) <= Date.now() + 10 * 60 * 1000 + 1000);
  assert.equal(authorizationUrl.origin, "https://api-t1.fyers.in");
  assert.equal(authorizationUrl.searchParams.get("redirect_uri"), "https://gateway.example/fyers/oauth/callback");
  assert.equal(res.headers["Cache-Control"], "no-store");
});

test("FYERS callback clears provider access token when encryption fails", async () => {
  const payload = { s: "ok", code: 200, access_token: "must-be-cleared" };
  const h = fyersHarness({ tokenPayload: payload, encryptionKey: "invalid-key-material" });
  const res = response();
  await routeHandler(h.router, "get", "/oauth/callback")({ query: { auth_code: "code", state: "9".repeat(64) } }, res);
  assert.equal(payload.access_token, "");
  assert.equal(h.calls.upsert.length, 0);
  assert.equal(new URL(res.redirectUrl).searchParams.get("fyers"), "error");
  assert.equal(res.headers["Cache-Control"], "no-store");
  assert.equal(res.headers["Referrer-Policy"], "no-referrer");
});
