"use strict";

const CHANNEL_PREFIX = "s-trade:market-data:";
const INSTRUMENT_ID = /^[A-Za-z0-9:_|.-]{1,160}$/;

function createMarketFeedFanoutEventBridge({ transport, fanout } = {}) {
  if (!transport || typeof transport.subscribe !== "function" ||
      !fanout || typeof fanout.dispatch !== "function") {
    throw new TypeError("Event bridge requires a subscribable transport and authenticated fanout.");
  }

  const channels = new Map();
  let closed = false;

  function channelFor(instrumentId) {
    if (typeof instrumentId !== "string" || !INSTRUMENT_ID.test(instrumentId)) {
      throw new TypeError("Market-feed instrument identity is invalid.");
    }
    return CHANNEL_PREFIX + encodeURIComponent(instrumentId);
  }

  async function acquire(instruments) {
    if (closed || !Array.isArray(instruments) || instruments.length < 1 ||
        instruments.length > 500) {
      throw new TypeError("A live event bridge and bounded instrument list are required.");
    }
    const selected = [...new Set(instruments)];
    if (selected.length !== instruments.length) {
      throw new TypeError("Market-feed event bridge instruments must be unique.");
    }

    const acquired = [];
    try {
      for (const instrumentId of selected) {
        const channel = channelFor(instrumentId);
        let entry = channels.get(channel);
        if (!entry) {
          entry = { count: 0, subscription: null, ready: null };
          channels.set(channel, entry);
          entry.ready = Promise.resolve().then(() => transport.subscribe(
            channel,
            event => fanout.dispatch(event),
          )).then(subscription => {
            if (!subscription || typeof subscription.unsubscribe !== "function") {
              throw new TypeError("Transport subscription must return unsubscribe().");
            }
            entry.subscription = subscription;
            return true;
          }).catch(error => {
            if (channels.get(channel) === entry) channels.delete(channel);
            throw error;
          });
        }
        entry.count += 1;
        acquired.push({ channel, entry });
        await entry.ready;
        if (closed || channels.get(channel) !== entry) {
          throw new TypeError("Market-feed event bridge closed during subscription.");
        }
      }
    } catch (error) {
      await releaseEntries(acquired);
      throw error;
    }

    let active = true;
    return Object.freeze({
      async release() {
        if (!active) return false;
        active = false;
        await releaseEntries(acquired);
        return true;
      },
    });
  }

  async function releaseEntries(entries) {
    for (const { channel, entry } of [...entries].reverse()) {
      if (channels.get(channel) !== entry) continue;
      entry.count = Math.max(0, entry.count - 1);
      if (entry.count !== 0) continue;
      channels.delete(channel);
      await entry.ready?.catch(() => {});
      if (entry.subscription) {
        try { await entry.subscription.unsubscribe(); } catch (_) {}
        entry.subscription = null;
      }
    }
  }

  async function close() {
    if (closed) return false;
    closed = true;
    const entries = [...channels.entries()];
    channels.clear();
    await Promise.allSettled(entries.map(async ([, entry]) => {
      await entry.ready?.catch(() => {});
      if (entry.subscription) await entry.subscription.unsubscribe();
    }));
    return true;
  }

  function getStatus() {
    return Object.freeze({
      closed,
      channelCount: channels.size,
      subscriberCount: [...channels.values()].reduce((total, entry) => total + entry.count, 0),
    });
  }

  return Object.freeze({ acquire, close, getStatus });
}

module.exports = { CHANNEL_PREFIX, createMarketFeedFanoutEventBridge };
