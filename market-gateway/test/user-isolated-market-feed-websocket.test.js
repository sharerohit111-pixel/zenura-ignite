"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const WebSocket = require("ws");
const { createAuthenticatedMarketFeedFanout } = require("../lib/authenticated-market-feed-fanout");
const { createMarketFeedWebSocketTicketStore } = require("../lib/market-feed-websocket-ticket-store");
const { createUserIsolatedMarketFeedWebSocketProxy } = require("../lib/user-isolated-market-feed-websocket");

async function setup({ enabled = true, authorizeInstrument = async () => ({ allowed: true, entitlementReference: "entitlement" }), eventBridge = null, providerStreamBridge = null } = {}) {
  const server = http.createServer((_req, res) => { res.writeHead(404); res.end(); });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const tickets = createMarketFeedWebSocketTicketStore();
  const fanout = createAuthenticatedMarketFeedFanout({
    authenticate: async credential => credential,
    authorizeInstrument,
  });
  const proxy = createUserIsolatedMarketFeedWebSocketProxy({
    server, ticketStore: tickets, fanout, eventBridge, providerStreamBridge,
    allowedOrigins: ["https://app.example"],
    isEnabled: () => enabled,
  });
  const address = server.address();
  return {
    server, tickets, fanout, proxy,
    url: "ws://127.0.0.1:" + address.port + "/market-feed/ws",
    async close() {
      proxy.close(); fanout.close();
      server.closeAllConnections?.();
      await new Promise(resolve => server.close(resolve));
    },
  };
}

function connect(url, ticket) {
  return new WebSocket(url, ["s-trade.v1", "ticket." + ticket], { headers: { Origin: "https://app.example" } });
}
function waitForClose(ws, timeoutMs = 500) {
  return new Promise(resolve => {
    const finish = () => { clearTimeout(timer); ws.off("close", finish); resolve(); };
    const timer = setTimeout(finish, timeoutMs);
    ws.once("close", finish);
  });
}
function waitForMessage(ws, predicate = () => true) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out waiting for WebSocket message")), 1500);
    const onMessage = raw => {
      let value;
      try { value = JSON.parse(raw.toString()); } catch (_) { return; }
      if (!predicate(value)) return;
      clearTimeout(timer); ws.off("message", onMessage); resolve(value);
    };
    ws.on("message", onMessage);
  });
}

test("WebSocket proxy authenticates a one-time ticket and forwards only subscribed instruments", async t => {
  const ctx = await setup(); t.after(() => ctx.close());
  const issued = ctx.tickets.issue({ userId: "user-a", tenantId: "tenant-a", providerId: "upstox", instruments: ["NSE:AAA"] });
  const ws = connect(ctx.url, issued.ticket); t.after(() => ws.close());
  await waitForMessage(ws, value => value.type === "status");
  const received = waitForMessage(ws, value => value.type === "market");
  await ctx.fanout.dispatch({ userId: "user-a", tenantId: "tenant-a", providerId: "upstox", instrumentId: "NSE:AAA", pricePaise: 123 });
  const message = await received;
  assert.equal(message.provider, "upstox");
  assert.equal(message.data.instrumentId, "NSE:AAA");
  assert.equal(ctx.proxy.getStatus().connectionCount, 1);
});

test("same-instrument provider updates cannot cross user or provider boundaries", async t => {
  const ctx = await setup(); t.after(() => ctx.close());
  const a = ctx.tickets.issue({ userId: "user-a", tenantId: "tenant", providerId: "fyers", instruments: ["NSE:AAA"] });
  const b = ctx.tickets.issue({ userId: "user-b", tenantId: "tenant", providerId: "fyers", instruments: ["NSE:AAA"] });
  const wsA = connect(ctx.url, a.ticket), wsB = connect(ctx.url, b.ticket);
  t.after(() => { wsA.close(); wsB.close(); });
  await Promise.all([waitForMessage(wsA, x => x.type === "status"), waitForMessage(wsB, x => x.type === "status")]);
  const receivedB = [];
  wsB.on("message", raw => { try { const value = JSON.parse(raw.toString()); if (value.type === "market") receivedB.push(value); } catch {} });
  const gotA = waitForMessage(wsA, x => x.type === "market");
  await ctx.fanout.dispatch({ userId: "user-a", tenantId: "tenant", providerId: "fyers", instrumentId: "NSE:AAA", sequence: 1 });
  assert.equal((await gotA).data.instrumentId, "NSE:AAA");
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(receivedB.length, 0);
  const gotB = waitForMessage(wsB, x => x.type === "market");
  await ctx.fanout.dispatch({ userId: "user-b", tenantId: "tenant", providerId: "fyers", instrumentId: "NSE:AAA", sequence: 2 });
  assert.equal((await gotB).data.sequence, 2);
  assert.equal(ctx.proxy.getStatus().connectionCount, 2);
});

test("proxy rejects disabled feeds, disallowed origins, reused tickets and denied entitlements", async t => {
  const disabled = await setup({ enabled: false }); t.after(() => disabled.close());
  const disabledTicket = disabled.tickets.issue({ userId: "u", tenantId: "t", providerId: "upstox", instruments: ["NSE:AAA"] });
  const denied = connect(disabled.url, disabledTicket.ticket);
  denied.on("error", () => {});
  await new Promise(resolve => denied.once("unexpected-response", (_req, res) => {
    assert.equal(res.statusCode, 503); res.resume(); res.once("end", resolve);
  }));

  const ctx = await setup({ authorizeInstrument: async () => ({ allowed: false }) }); t.after(() => ctx.close());
  const badOrigin = new WebSocket(ctx.url, ["s-trade.v1", "ticket." + "a".repeat(64)], {
    headers: { Origin: "https://evil.example" },
  });
  badOrigin.on("error", () => {});
  await new Promise(resolve => badOrigin.once("unexpected-response", (_req, res) => {
    assert.equal(res.statusCode, 403); res.resume(); res.once("end", resolve);
  }));

  const issued = ctx.tickets.issue({ userId: "u", tenantId: "t", providerId: "upstox", instruments: ["NSE:AAA"] });
  const ws = connect(ctx.url, issued.ticket);
  ws.on("error", () => {});
  await waitForClose(ws);
  const reused = connect(ctx.url, issued.ticket);
  reused.on("error", () => {});
  await new Promise(resolve => reused.once("unexpected-response", (_req, res) => {
    assert.equal(res.statusCode, 401); res.resume(); res.once("end", resolve);
  }));
});

test("WebSocket session acquires and releases shared transport subscriptions", async t => {
  let acquired = 0;
  let released = 0;
  const ctx = await setup({
    eventBridge: {
      async acquire(instruments) {
        acquired += 1;
        assert.deepEqual(instruments, ["NSE:AAA", "NSE:BBB"]);
        return { async release() { released += 1; } };
      },
    },
  });
  t.after(() => ctx.close());
  const issued = ctx.tickets.issue({
    userId: "user-a", tenantId: "tenant-a", providerId: "fyers",
    instruments: ["NSE:AAA", "NSE:BBB"],
  });
  const ws = connect(ctx.url, issued.ticket);
  await waitForMessage(ws, value => value.type === "status");
  assert.equal(acquired, 1);
  ws.close();
  await waitForClose(ws);
  for (let i = 0; i < 10 && released === 0; i++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(released, 1);
});

test("WebSocket session opens and closes its per-user provider stream lifecycle", async t => {
  const opened = [];
  const closed = [];
  const ctx = await setup({
    providerStreamBridge: {
      async openStream({ principal, ticket }) {
        opened.push({ principal, ticket });
        return { async close() { closed.push(principal.userId); } };
      },
    },
  });
  t.after(() => ctx.close());
  const issued = ctx.tickets.issue({
    userId: "user-stream", tenantId: "tenant-stream", providerId: "upstox",
    instruments: ["NSE:AAA"],
  });
  const ws = connect(ctx.url, issued.ticket);
  await waitForMessage(ws, value => value.type === "status");
  assert.equal(opened.length, 1);
  assert.equal(opened[0].principal.userId, "user-stream");
  assert.equal(opened[0].ticket.providerId, "upstox");
  ws.close();
  await waitForClose(ws);
  for (let i = 0; i < 20 && closed.length === 0; i++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.deepEqual(closed, ["user-stream"]);
});
