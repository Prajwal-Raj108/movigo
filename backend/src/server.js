// Entry point: starts the HTTP server and background jobs, and shuts down cleanly.
const config = require("./config");
const logger = require("./utils/logger");
const { pool } = require("./db/pool");
const { createApp } = require("./app");

const app = createApp();
const server = app.listen(config.port, () => {
  logger.info(`API listening on http://localhost:${config.port}`);
});

const jobs = [];
// Background jobs. Set ENABLE_JOBS=false on extra instances (stage 4) — running them on
// several servers is harmless (idempotent), just wasteful.
if (config.enableJobs) {
  const { startExpireHoldsJob } = require("./jobs/expireHolds");
  jobs.push(startExpireHoldsJob());
  // Payment reconciliation needs Razorpay keys; without them there is nothing to ask.
  if (config.razorpay.keyId && config.razorpay.keySecret) {
    const { startReconcilePaymentsJob } = require("./jobs/reconcilePayments");
    jobs.push(startReconcilePaymentsJob());
  }
  logger.info(`Background jobs started: ${jobs.length} (expireHolds every 30 s, reconcilePayments every 2 min)`);
}

// Graceful shutdown: stop accepting requests, let in-flight ones finish, close DB pool.
function shutdown(signal) {
  logger.info(`${signal} received, shutting down`);
  jobs.forEach((job) => job.stop());
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref(); // force-exit if something hangs
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
