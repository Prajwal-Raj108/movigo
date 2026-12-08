// Structured logging with pino: every log line is JSON ({ level, time, msg, ... }),
// which log tools can search and filter. Much better than console.log in production.
const pino = require("pino");
const config = require("../config");

const logger = pino({
  level: config.logLevel,
  // Never write secrets to logs: the JWT in the Authorization header is a password-equivalent.
  redact: ["req.headers.authorization", "req.headers.cookie"],
});

module.exports = logger;
