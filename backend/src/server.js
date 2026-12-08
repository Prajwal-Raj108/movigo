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
// Background jobs are registered here in a later step.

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
