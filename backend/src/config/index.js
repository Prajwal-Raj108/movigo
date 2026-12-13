// Loads environment variables once and exposes them as a typed, validated object.
// Every other file imports config from here instead of reading process.env directly,
// so a missing/invalid variable fails fast at startup, not in the middle of a request.
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../../.env"), quiet: true });
const { z } = require("zod");

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3000),
  CORS_ORIGIN: z.string().default("http://localhost:5173"),
  DATABASE_URL: z.string().min(1),
  TEST_DATABASE_URL: z.string().optional(),
  // Postgres connections per server process (3 servers × 10 + listeners stays well under
  // Postgres's default limit of 100).
  DB_POOL_MAX: z.coerce.number().int().positive().default(10),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be a long random string"),
  JWT_EXPIRES_IN: z.string().default("1h"),
  HOLD_DURATION_MINUTES: z.coerce.number().int().positive().default(5),
  MAX_SEATS_PER_BOOKING: z.coerce.number().int().positive().default(10),
  CANCELLATION_CUTOFF_MINUTES: z.coerce.number().int().nonnegative().default(60),
  ENABLE_JOBS: z.enum(["true", "false"]).default("true"),
  // Demo data: keep sample shows for the next 7 days (jobs/scheduleShows.js). false = real show data.
  AUTO_SCHEDULE_SHOWS: z.enum(["true", "false"]).default("true"),
  // ---- Stage 4: scaling ----
  // Redis is optional: without REDIS_URL the app works exactly as before (no cache, rate-limit
  // counters in memory). With it: shared cache + shared rate-limit counters across servers.
  REDIS_URL: z.string().optional().default(""),
  TEST_REDIS_URL: z.string().optional().default(""),
  CACHE_ENABLED: z.enum(["true", "false"]).default("true"),
  // Number of proxies in front of us (Nginx = 1). 0 = no proxy: don't trust X-Forwarded-For.
  TRUST_PROXY: z.coerce.number().int().nonnegative().default(0),
  // Rate limits (per window). Raised only for load-test runs, never in normal use.
  RATE_LIMIT_API: z.coerce.number().int().positive().default(300),
  RATE_LIMIT_AUTH: z.coerce.number().int().positive().default(20),
  RATE_LIMIT_HOLDS: z.coerce.number().int().positive().default(10),
  LOG_LEVEL: z.string().default("info"),
  // Load testing only (D-071): > 0 writes runtime metrics (CPU, event-loop delay, memory, DB pool)
  // to stdout every N ms. 0 = off (default).
  METRICS_LOG_MS: z.coerce.number().int().nonnegative().default(0),
  // Payments are optional at startup: without keys the API runs, payment endpoints answer 503.
  RAZORPAY_KEY_ID: z.string().optional().default(""),
  RAZORPAY_KEY_SECRET: z.string().optional().default(""),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional().default(""),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  // Startup error: print which variables are wrong and stop.
  console.error("Invalid environment configuration:", z.prettifyError(parsed.error));
  process.exit(1);
}
const env = parsed.data;
const isTest = env.NODE_ENV === "test";

if (isTest && !env.TEST_DATABASE_URL) {
  console.error("TEST_DATABASE_URL is required when NODE_ENV=test");
  process.exit(1);
}

// Safety: live keys move real money. Outside production only test keys are accepted.
if (env.NODE_ENV !== "production" && env.RAZORPAY_KEY_ID && !env.RAZORPAY_KEY_ID.startsWith("rzp_test_")) {
  console.error("Only Razorpay TEST keys (rzp_test_...) are allowed outside production");
  process.exit(1);
}

// Tests never use your real keys: fixed fake secrets, and Razorpay itself is replaced by a fake.
const razorpay = isTest
  ? { keyId: "rzp_test_fakekey", keySecret: "test_key_secret", webhookSecret: "test_webhook_secret" }
  : { keyId: env.RAZORPAY_KEY_ID, keySecret: env.RAZORPAY_KEY_SECRET, webhookSecret: env.RAZORPAY_WEBHOOK_SECRET };

module.exports = {
  env: env.NODE_ENV,
  isTest,
  port: env.PORT,
  corsOrigin: env.CORS_ORIGIN,
  // Tests always use the separate test database so they never touch dev data.
  databaseUrl: isTest ? env.TEST_DATABASE_URL : env.DATABASE_URL,
  dbPoolMax: env.DB_POOL_MAX,
  jwt: { secret: env.JWT_SECRET, expiresIn: env.JWT_EXPIRES_IN },
  booking: {
    holdMinutes: env.HOLD_DURATION_MINUTES,
    maxSeats: env.MAX_SEATS_PER_BOOKING,
    cancellationCutoffMinutes: env.CANCELLATION_CUTOFF_MINUTES,
  },
  razorpay,
  currency: "INR",
  enableJobs: env.ENABLE_JOBS === "true" && !isTest,
  autoScheduleShows: env.AUTO_SCHEDULE_SHOWS === "true",
  // Tests use a separate Redis database (index) only when TEST_REDIS_URL is set.
  redisUrl: isTest ? env.TEST_REDIS_URL : env.REDIS_URL,
  // Off in tests (each test resets the DB, a cache would serve the previous test's data);
  // tests/cache.test.js switches it on explicitly.
  cacheEnabled: !isTest && env.CACHE_ENABLED === "true",
  trustProxy: env.TRUST_PROXY,
  rateLimits: { api: env.RATE_LIMIT_API, auth: env.RATE_LIMIT_AUTH, holds: env.RATE_LIMIT_HOLDS },
  logLevel: isTest ? "silent" : env.LOG_LEVEL,
  metricsLogMs: env.METRICS_LOG_MS,
};
