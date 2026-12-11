// One shared Redis client for the process (cache + rate-limit counters).
//
// Rule: Redis is a HELPER, never required for correctness (D-059). So:
//  - no REDIS_URL → `getRedis()` returns null and callers skip Redis entirely;
//  - Redis down → commands fail FAST (no offline queue) and callers fall back to Postgres
//    instead of hanging; the client keeps reconnecting in the background.
const { createClient } = require("redis");
const config = require("../config");
const logger = require("../utils/logger");

let client = null;
let closed = false; // after closeRedis() (shutdown), never reconnect
let lastErrorLog = 0;

function getRedis() {
  if (!config.redisUrl || closed) return null;
  if (client) return client;
  client = createClient({
    url: config.redisUrl,
    // While disconnected, reject commands immediately instead of queueing them: a request
    // must never wait for Redis to come back.
    disableOfflineQueue: true,
    socket: {
      connectTimeout: 2000,
      reconnectStrategy: (retries) => Math.min(retries * 200, 5000), // back off up to 5 s
    },
  });
  client.on("error", (err) => {
    // Log at most every 10 s so a Redis outage doesn't flood the logs.
    if (Date.now() - lastErrorLog > 10_000) {
      lastErrorLog = Date.now();
      logger.warn({ err: err.message }, "Redis unavailable; continuing without it");
    }
  });
  client.connect().catch(() => {}); // errors are reported by the 'error' handler above
  return client;
}

/** True when Redis is configured AND currently connected. */
const redisReady = () => Boolean(client && client.isReady);

/** Runs a Redis command with a time limit; resolves to `fallback` on any problem. */
async function safely(fn, fallback = null, timeoutMs = 150) {
  const c = getRedis();
  if (!c || !c.isReady) return fallback;
  let timer;
  try {
    return await Promise.race([
      fn(c),
      new Promise((resolve) => { timer = setTimeout(() => resolve(fallback), timeoutMs); }),
    ]);
  } catch {
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}

/** For one-off scripts (seed): wait up to `timeoutMs` for the first connection. True if ready. */
async function waitForRedis(timeoutMs = 2000) {
  const c = getRedis();
  if (!c) return false;
  if (c.isReady) return true;
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs);
    c.once("ready", () => { clearTimeout(timer); resolve(true); });
  });
}

async function closeRedis() {
  closed = true;
  if (client) {
    const c = client;
    client = null;
    await c.quit().catch(() => c.disconnect().catch(() => {}));
  }
}

module.exports = { getRedis, redisReady, safely, waitForRedis, closeRedis };
