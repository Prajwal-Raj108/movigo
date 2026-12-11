// Rate limiting: caps how many requests one client can make in a time window.
// Protects against brute-force logins, bots hoarding seats, and accidental floods.
//
// Where the counters live (D-061):
//  - with REDIS_URL: in Redis, SHARED by all servers. With 3 servers behind Nginx, per-server
//    counters would silently allow 3× the limit (each server counts only its share).
//  - without Redis: in this process's memory (fine for one server).
// If Redis fails mid-way, requests are let through (fail open): a broken limiter must not
// take the whole site down. Correctness (no double booking) never depends on rate limits.
//
// Behind Nginx, req.ip is the REAL client IP only because app.js sets `trust proxy` (D-062).
// Disabled in tests.
const { rateLimit } = require("express-rate-limit");
const { RedisStore } = require("rate-limit-redis");
const config = require("../config");
const { getRedis } = require("../db/redis");

// The store loads a Lua script at startup; if Redis isn't reachable yet that promise rejects.
// Swallow it (the store reloads the script on first use) so it can't crash the process.
class SafeRedisStore extends RedisStore {
  async init(options) {
    try {
      await super.init(options);
    } catch {
      /* Redis not ready yet: the script is loaded lazily on the next request */
    }
  }
}

function store(prefix) {
  if (config.isTest) return undefined; // limits are skipped in tests; don't open a Redis connection
  const redis = getRedis();
  if (!redis) return undefined; // default in-memory store
  return new SafeRedisStore({ prefix: `rl:${prefix}:`, sendCommand: (...args) => redis.sendCommand(args) });
}

const tooMany = (req, res) =>
  res.status(429).json({ error: { code: "RATE_LIMITED", message: "Too many requests, slow down" } });

const common = {
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler: tooMany,
  skip: () => config.isTest,
  passOnStoreError: true, // Redis down → let the request through (see top)
};

// Whole API, per IP.
const apiLimiter = rateLimit({ ...common, windowMs: 15 * 60 * 1000, limit: config.rateLimits.api, store: store("api") });

// Login / register, per IP: slows down password guessing.
const authLimiter = rateLimit({ ...common, windowMs: 15 * 60 * 1000, limit: config.rateLimits.auth, store: store("auth") });

// Holding seats, per logged-in USER (not IP): stricter, the action that blocks seats.
const holdLimiter = rateLimit({
  ...common,
  windowMs: 60 * 1000,
  limit: config.rateLimits.holds,
  keyGenerator: (req) => `user:${req.user.id}`,
  store: store("holds"),
});

module.exports = { apiLimiter, authLimiter, holdLimiter };
