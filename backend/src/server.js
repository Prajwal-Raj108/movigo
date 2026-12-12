// Entry point: starts the HTTP server and background jobs, and shuts down cleanly.
const config = require("./config");
const logger = require("./utils/logger");
const { pool } = require("./db/pool");
const { createApp } = require("./app");

const { attachSocketServer } = require("./realtime/socket");
const { startSeatChangeListener } = require("./realtime/seatChanges");
const { closeRedis } = require("./db/redis");

const app = createApp();
const server = app.listen(config.port, () => {
  logger.info(`API listening on http://localhost:${config.port}`);
});

// Live seat map: every server hears every seat change (Postgres NOTIFY), clears the cached
// seat map and tells its own Socket.IO viewers. Runs on EVERY server, unlike the jobs below.
const { io, emitSeatChanges } = attachSocketServer(server);
const seatListener = startSeatChangeListener(emitSeatChanges);

const jobs = [];
// Background jobs: only on ONE server (ENABLE_JOBS=true on api1, false on api2/api3).
// Running them everywhere would still be correct (idempotent + SKIP LOCKED), just wasteful.
if (config.enableJobs) {
  const { startExpireHoldsJob } = require("./jobs/expireHolds");
  jobs.push(startExpireHoldsJob());
  // Payment reconciliation needs Razorpay keys; without them there is nothing to ask.
  if (config.razorpay.keyId && config.razorpay.keySecret) {
    const { startReconcilePaymentsJob } = require("./jobs/reconcilePayments");
    jobs.push(startReconcilePaymentsJob());
  }
  // Demo data: keep sample shows for the next 7 days (runs now, then hourly).
  if (config.autoScheduleShows) {
    const { startScheduleShowsJob } = require("./jobs/scheduleShows");
    jobs.push(startScheduleShowsJob());
  }
  logger.info(`Background jobs started: ${jobs.length} (expireHolds 30 s, reconcilePayments 2 min, scheduleShows hourly)`);
}

// Graceful shutdown: stop accepting requests, let in-flight ones finish, close DB pool.
function shutdown(signal) {
  logger.info(`${signal} received, shutting down`);
  jobs.forEach((job) => job.stop());
  io.close(); // closes WebSockets (browsers reconnect to another server) and the HTTP server
  server.close(async () => {
    await seatListener.stop();
    await closeRedis();
    await pool.end();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref(); // force-exit if something hangs
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
