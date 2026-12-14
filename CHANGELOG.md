# Changelog

All notable changes, newest first. One entry per stage / meaningful step.

## [Unreleased]

### Renamed to Movigo (2026-12-14)
- Project, app brand, packages and Docker project/database/user renamed from the working names
  "ticket-booking-system" / "marquee" to **Movigo** (D-072). Repo prepared for GitHub: raw Stage 5 logs committed,
  test JWTs redacted, `.claude/` and `.impeccable/` ignored, README facts current.

### Stage 5 results (2026-12-14)
- All 16 tests run (T01–T16), raw data in `loadtest/stage5-2026-12-14/raw/`; REPORT.md §1, §7–§13 filled from it,
  plus REPORT.pdf. One server: browse 12,500 req/s (cache on) / 6,500 (off), mixed 9,000 / 4,500 actions/s; Docker 3
  servers 4,000 req/s / 2,250 actions/s; 0 double bookings in all SQL checks; failover 0 failed of 359,931.
- README, interview notes, doubts and CLAUDE.md status now quote Stage 5 numbers (Stage 4 kept as an old record).

### Stage 5 method decisions before the runs (2026-12-14)
- A first attempt was rolled back completely (results deleted, the rows it wrote removed from the Docker database).
  Added (D-070): dropped ≥ 1% = fail; capacity search with no gap > 500 / 250 (`tools/ladder_selftest.py`); fresh
  database before every test, Docker test database `marquee_load` via `APP_DB`; charger enforced and recorded.

### Stage 5 preparation (2026-12-14)
- Runtime metrics switch `METRICS_LOG_MS` (off by default; CPU, event-loop delay, memory, DB pool, cache hits per
  server) + 3 tests (63 total). New k6 scripts `capacity.js`, `littles-law.js`, `dup-key.js`; runner
  `loadtest/tools/stage5.py`; tokens helper. Smoke runs found and fixed 5 measuring problems (report §6a). (D-071)

### Stage 5 test plan (2026-12-14)
- Plan for re-running every test in one session (Jest, race, duplicate request, capacity browse/mixed with cache
  on/off, fixed-rate comparisons, Little's Law check, soak, Docker 3-server capacity + failover):
  loadtest/stage5-2026-12-14/REPORT.md (D-070). Stage 4 results moved to loadtest/stage4-2026-12-11/ (marked old).

### Load-test docs corrected (2026-12-13)
- Stage 4 k6 runs relabelled: they were fixed loads, not stress/capacity tests. "Stress" → "heavy fixed load";
  requests/s marked as whole-run averages (ramps included); p99 added; failover per-server counts removed
  (log window held other traffic); all "≈ 60,000 real users" / capacity claims removed. Raw numbers re-checked
  against the k6 output: unchanged. Files: loadtest/, README, interview notes, concepts, doubts, decisions, edge cases, CLAUDE.md.

### Show scheduler (2026-12-13)
- New job `scheduleShows`: keeps sample shows for the next 7 days (start-up + hourly, api1 only), insert-only
  and idempotent via `UNIQUE(screen_id, starts_at)` + `ON CONFLICT DO NOTHING`. Seed reuses it (7 days).
  `AUTO_SCHEDULE_SHOWS` setting. 60 tests (3 new). Dev and Docker databases topped up. (D-069)

### Stage 4 — Scaling (2026-12-11)
- Redis (optional, fail-fast): cache-aside for movies, cities, shows, showtimes (30 s) and seat maps
  (60 s + cleared on every seat change); lazy expiry applied to cached maps; single flight; double delete.
- Migration 5: trigger on show_seats → Postgres NOTIFY after COMMIT; every server LISTENs, clears the
  cached map and pushes changes to Socket.IO rooms (no Redis adapter, WebSocket-only, no sticky sessions).
- Frontend: live seat map with a LIVE badge, resync after reconnect.
- Multi-server safety: rate-limit counters in Redis (fail open), `trust proxy`, health check with Redis
  ("degraded"), configurable limits and DB pool size, jobs only on api1.
- Docker: backend Dockerfile (slim, non-root, healthcheck), Nginx multi-stage image, docker-compose with
  postgres, redis, one-shot setup (migrate + seed if empty), api1–3, nginx :8080.
- k6: race / browse / mixed scripts + SQL proof. One-server baseline: 300-user race → 0 double bookings;
  cache +47% throughput at the same fixed load. Docker run (Nginx + 3 servers): race 0/0/0, cache +41%,
  failover with api2 stopped → 0 failed requests. (Fixed loads only; no stress/capacity test.)
- Fix: seed/setup now waits for Redis before clearing the cache (it silently cleared nothing before).
- 57 tests (6 new for cache, NOTIFY, live updates), verified against broken code.
- Docs: decisions D-059..D-067, concepts §44 (LISTEN/NOTIFY) + §20/§39–43 updated, edge cases 27–31,
  interview notes, architecture, loadtest/README + RESULTS.

### Stage 3 — Frontend (2026-12-09)
- React + Vite app in `frontend/`, built from the approved prototype design (red/black, popcorn).
- Every user-facing backend feature has a screen: sign in / register / session, movies, search,
  city, showtimes, seat map + atomic hold, checkout with Razorpay, verify + polling, ticket,
  my tickets (pay pending, release, cancel + refund state).
- Handles 409 SEATS_TAKEN, ACTIVE_HOLD_EXISTS, HOLD_EXPIRED, payment failure, slow
  confirmation, late-payment refund, 401 expiry, network errors (retry with the same key).
- Buttons grow slightly on hover and press in on click (off with reduced motion).
- Backend: `paymentStatus` + `show.movieId` on bookings, `GET /api/cities` (51 tests).
- Docs: frontend/README.md, decisions D-052..D-058, concepts §37, api.md.

### Stage 2 — Payments (2026-12-08)
- Verified live (Razorpay test mode + ngrok): card payment, webhooks accepted, browser/webhook race confirmed once, late payment confirmed.
- Dev page: Pay / Release for pending bookings; Indian test card numbers.
- Razorpay test mode: one gateway module, test keys only outside production, fake gateway in tests.
- `POST /api/bookings/:id/payment-order`: one order per booking, amount from the DB, saved before paying.
- `confirmBooking()`: single idempotent confirmation (locks booking → payment → seats); late payments
  confirmed if seats are free, otherwise refunded; payments for released bookings / started shows refunded.
- Browser path `POST /api/payments/verify` (HMAC, ownership, payment re-fetched).
- Webhook `POST /api/webhooks/razorpay` (raw body, HMAC, event dedupe, retries).
- Refunds via outbox (REFUND_PENDING) on cancel and late payments; reconciliation job every 2 min.
- Migration 4: UNIQUE(booking_id) on payments, REFUND_PENDING, refunded_at.
- Dev-only checkout page at `/dev/`. ngrok installed.
- 50 tests (17 new for payments), verified against broken code.
- Docs: payments.md rewritten, decisions D-040..D-051, concepts §32–35, interview notes.

### Stage 1 — Backend core (2026-12-08)
- Backend skeleton: Express 5, zod-validated config, pg pool + transactions, helmet, CORS,
  pino logging, central error handler (`{ error: { code, message } }`), `/api/health`.
- Migrations for all 12 tables (incl. payments, idempotency, webhooks for stage 2); status
  consistency CHECK, partial UNIQUE "one pending hold per user per show", updated_at triggers.
- Seed script: 5 movies, 3 theatres, 6 screens × 120 seats, 54 shows, demo user.
- Auth: register, login, me (bcrypt, JWT; identical errors for unknown email / wrong password).
- Catalog: movies, shows (IST date + city filters), show details, seat map with lazy expiry.
- Atomic multi-seat holds: one transaction, sorted locking, conditional UPDATE, all or none.
- Idempotency keys on holds; release hold; my bookings; cancel (60-min cutoff); ownership → 404.
- Cleanup job (30 s, SKIP LOCKED); rate limiting (API, auth, holds).
- 33 tests incl. 50-user race, deadlock, idempotency, IDOR; verified against broken code.
- Docs: decisions D-021..D-039, database, API, state machines, edge cases, concepts §27–31.

### Stage 0 — Setup (2026-12-08)
- Installed PostgreSQL 16 (Homebrew), started as a background service.
- Created databases `ticketing_dev` (development) and `ticketing_test` (automated tests).
- Initialised git repository (`main` branch) with `.gitignore` (keeps `.env`, `node_modules` out).
- Created folder structure: `backend/src/{config,db,routes,controllers,services,middleware,jobs,utils}`, `backend/tests`, `docs/`.
- Added `.env.example` listing every environment variable the app will need.
- Wrote documentation: README, requirements, architecture, decisions (D-001…D-020),
  database, state machines, API, edge cases, payments, concepts, glossary,
  interview notes, review.
