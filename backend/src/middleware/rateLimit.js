// Rate limiting: caps how many requests one client can make in a time window.
// Protects against brute-force logins, bots hoarding seats, and accidental floods.
//
// Counters live in this server's memory for now. With several servers (stage 4) each
// would count separately → a shared store (Redis) is needed then. Disabled in tests.
const rateLimit = require("express-rate-limit");
const config = require("../config");

const tooMany = (req, res) =>
  res.status(429).json({ error: { code: "RATE_LIMITED", message: "Too many requests, slow down" } });

const common = { standardHeaders: "draft-8", legacyHeaders: false, handler: tooMany, skip: () => config.isTest };

// Whole API, per IP.
const apiLimiter = rateLimit({ ...common, windowMs: 15 * 60 * 1000, limit: 300 });

// Login / register, per IP: slows down password guessing.
const authLimiter = rateLimit({ ...common, windowMs: 15 * 60 * 1000, limit: 20 });

// Holding seats, per logged-in USER (not IP): stricter, the action that blocks seats.
const holdLimiter = rateLimit({
  ...common,
  windowMs: 60 * 1000,
  limit: 10,
  keyGenerator: (req) => `user:${req.user.id}`,
});

module.exports = { apiLimiter, authLimiter, holdLimiter };
