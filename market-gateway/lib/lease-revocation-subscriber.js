"use strict";

const TERMINAL_CHANNEL_STATES = new Set(["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"]);

function createLeaseRevocationSubscriber({
  client,
  userId,
  leaseId,
  acquiredAtMs,
  verifyLease,
  onRevoked,
  onError = () => {},
  clock = () => Date.now(),
}) {
  if (!client || typeof client.channel !== "function" ||
      typeof client.removeChannel !== "function" ||
      typeof userId !== "string" || !userId ||
      typeof leaseId !== "string" || !leaseId ||
      !Number.isSafeInteger(acquiredAtMs) || acquiredAtMs < 0 ||
      typeof verifyLease !== "function" || typeof onRevoked !== "function" ||
      typeof onError !== "function" || typeof clock !== "function") {
    throw new TypeError("Lease revocation subscriber dependencies are invalid.");
  }

  let stopped = false;
  let verificationInFlight = false;
  let channel;
  let channelRemoved = false;

  function removeChannel() {
    if (channelRemoved || !channel) return;
    channelRemoved = true;
    Promise.resolve(client.removeChannel(channel)).catch(() => {});
  }

  function revoke(reason) {
    if (stopped) return false;
    stopped = true;
    removeChannel();
    onRevoked(reason);
    return true;
  }

  async function verifyCurrentLease() {
    if (stopped || verificationInFlight) return;
    verificationInFlight = true;
    try {
      const active = await verifyLease();
      if (!stopped && active === false) revoke("lease_not_current");
      else if (!stopped && active !== true) {
        onError(new Error("Lease verification returned an invalid result."));
      }
    } catch (error) {
      if (!stopped) onError(error);
    } finally {
      verificationInFlight = false;
    }
  }

  channel = client.channel("paper-market-stream-lease:" + userId + ":" + leaseId)
    .on("postgres_changes", {
      event: "UPDATE",
      schema: "public",
      table: "paper_market_stream_leases",
      filter: "user_id=eq." + userId,
    }, (payload) => {
      if (stopped) return;
      const row = payload && payload.new;
      if (!row || row.user_id !== userId) return;
      // Ignore delayed notifications from a generation that predates this lease.
      if (!Number.isSafeInteger(row.updated_at_ms) || row.updated_at_ms < acquiredAtMs) return;
      if (row.lease_id !== leaseId || row.revoked === true ||
          !Number.isSafeInteger(row.expires_at_ms) || row.expires_at_ms <= clock()) {
        revoke("lease_revoked_or_replaced");
      }
    })
    .subscribe((status, error) => {
      if (stopped) return;
      if (status === "SUBSCRIBED") {
        // Reconcile on initial subscribe and every successful reconnect. Realtime
        // may have been disconnected while a revocation was committed.
        void verifyCurrentLease();
      } else if (TERMINAL_CHANNEL_STATES.has(status)) {
        // The lease heartbeat remains authoritative while Realtime is unavailable.
        onError(error || new Error("Lease revocation channel state: " + status));
      }
    });

  return Object.freeze({
    stop() {
      if (stopped) return false;
      stopped = true;
      removeChannel();
      return true;
    },
  });
}

module.exports = { createLeaseRevocationSubscriber };
