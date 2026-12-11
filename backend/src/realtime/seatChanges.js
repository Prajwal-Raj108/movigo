// Hears every seat change from Postgres (LISTEN 'seat_changes', sent by the trigger from
// migration 5) and, per show:
//   1. clears the cached seat map in Redis (so the next reader rebuilds it from Postgres);
//   2. pushes the changed seats to everyone viewing that show (Socket.IO, see socket.js).
//
// Every API server runs its own listener, so every server hears every change and tells ITS
// OWN connected browsers. That's why we don't need the Socket.IO Redis adapter (D-064).
// NOTIFY arrives only after COMMIT, so we never announce a change that could still roll back.
const { Client } = require("pg");
const config = require("../config");
const logger = require("../utils/logger");
const { invalidate, invalidatePattern } = require("../db/cache");

const FLUSH_MS = 50; // group bursts (one hold of 4 seats = 4 notifications → 1 message)

function startSeatChangeListener(onSeatsChanged) {
  let client = null;
  let stopped = false;
  let retryMs = 500;
  const pending = new Map(); // showId → Map(seatId → status)
  let flushTimer = null;

  function flush() {
    flushTimer = null;
    const batch = [...pending.entries()];
    pending.clear();
    for (const [showId, seats] of batch) {
      invalidate(`seatmap:${showId}`);
      onSeatsChanged(showId, [...seats.entries()].map(([id, status]) => ({ id, status })));
    }
  }

  function onNotification(msg) {
    try {
      const { showId, seatId, status } = JSON.parse(msg.payload);
      if (!pending.has(showId)) pending.set(showId, new Map());
      pending.get(showId).set(Number(seatId), status); // the last status per seat wins
      flushTimer ??= setTimeout(flush, FLUSH_MS);
    } catch (err) {
      logger.warn({ err: err.message }, "Bad seat_changes payload");
    }
  }

  async function connect() {
    if (stopped) return;
    client = new Client({ connectionString: config.databaseUrl });
    client.on("notification", onNotification);
    client.on("error", () => {}); // handled by 'end' → reconnect
    client.on("end", () => {
      if (stopped) return;
      logger.warn(`Seat-change listener disconnected; reconnecting in ${retryMs} ms`);
      setTimeout(connect, retryMs);
      retryMs = Math.min(retryMs * 2, 10_000);
    });
    try {
      await client.connect();
      await client.query("LISTEN seat_changes");
      retryMs = 500;
      // Changes made while we weren't listening were missed: drop every cached seat map
      // instead of trusting it (the 60 s TTL would also fix it, this is faster).
      await invalidatePattern("seatmap:*");
      logger.info("Listening for seat changes");
    } catch (err) {
      logger.warn({ err: err.message }, "Seat-change listener could not connect");
      client.end().catch(() => {}); // triggers 'end' → retry
    }
  }

  connect();
  return {
    async stop() {
      stopped = true;
      if (flushTimer) clearTimeout(flushTimer);
      await client?.end().catch(() => {});
    },
  };
}

module.exports = { startSeatChangeListener };
