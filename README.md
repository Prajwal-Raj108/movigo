# Ticket Booking System (working name)

A movie ticket booking system in the style of BookMyShow: browse movies and shows,
pick seats on a seat map, hold them for a few minutes, pay with Razorpay (test mode),
and get a confirmed booking.

The focus is **how it is built**, not feature count: correct behaviour when many people
book the same seat at once, safe payments, and security against common attacks.

> Status: **Stages 0–5 done** — React app ("marquee.") + booking API with atomic holds,
> Razorpay test-mode payments, Redis cache, live seat map, Docker Compose with Nginx in front of
> 3 API servers, and k6 load and capacity tests (Stage 5). 63 passing backend tests.
> **300 users racing for the same seats → 0 double bookings (proven in SQL).** Results below.

---

## Key features

| Problem | How it's solved |
|---|---|
| Two people booking the same seat | Check-and-change in **one atomic SQL `UPDATE`** — exactly one winner |
| Holding 4 seats but only getting 3 | All seats held in **one transaction** — all or none |
| Deadlocks on overlapping seat groups | Seats always locked in **sorted order** |
| Abandoned holds | `hold_expires_at` timestamp + lazy expiry + cleanup job (no in-memory timers) |
| Double-clicks / network retries | **Idempotency keys** |
| Viewing / cancelling other people's bookings | Ownership in every query, **404** for not-yours, **UUID** ids |
| Fake "payment succeeded" requests | **Signature verification** (HMAC) |
| User closes tab after paying | **Webhooks** + reconciliation job |
| Paid after the hold expired and seat was taken | **Automatic refund** |
| Thousands viewing the same seat map | **Redis cache-aside**, cleared after every committed seat change (Postgres NOTIFY) |
| Seat map out of date | **Live updates** over WebSocket, pushed by every server |
| More traffic than one server can take | **3 stateless servers behind Nginx**, shared rate limits in Redis |

Full list with scenarios and tests: [`docs/edge-cases.md`](docs/edge-cases.md).

---

## Tech stack

Node.js + Express · PostgreSQL (raw SQL via `pg`, LISTEN/NOTIFY) · Razorpay test mode · JWT + bcrypt ·
React + Vite, plain CSS · Redis · Socket.IO · Docker Compose · Nginx · k6.
Reasons for each choice: [`docs/decisions.md`](docs/decisions.md).

---

## Architecture (Stage 4)

```
 Browser ──HTTP + WebSocket──▶ Nginx :8080  (React build + load balancer)
                                 ├──▶ api1 (runs the jobs) ─┐
                                 ├──▶ api2 ─────────────────┼──▶ PostgreSQL (source of truth)
                                 └──▶ api3 ─────────────────┘        │ trigger → NOTIFY after COMMIT
                                        │   ▲      ▲                  │
                                        │   │      └──── LISTEN ──────┘ (every server hears every seat change)
                                        ▼   │
                                       Redis (cache + shared rate-limit counters)
 Razorpay ──webhook──▶ ngrok ──▶ Nginx
```
*Redis makes it fast; Postgres makes it correct.* Details: [docs/architecture.md](docs/architecture.md).

## Load test results (k6, Stage 5) — full report: [loadtest/stage5-2026-12-14/REPORT.md](loadtest/stage5-2026-12-14/REPORT.md) ([PDF](loadtest/stage5-2026-12-14/REPORT.pdf))

16 tests, each starting from a fresh database, on one MacBook Air M2 (k6 on the same laptop). Targets: read p95
< 200 ms, hold p95 < 500 ms, errors < 1%, k6 able to send the full rate (dropped < 1%), 0 double bookings.
**Safe limit** = highest rate that passed every target twice; **breaking point** = lowest that failed, just above it.

| Test | Result |
|---|---|
| **Browse capacity, one server, cache on / off** | safe limit **12,500 / 6,500 requests/s** (breaks at 13,000 / 7,000) |
| **Mixed capacity** (90% browse, 10% booking on one show), one server, cache on / off | safe limit **9,000 / 4,500 actions/s** (≈ 9,200 / 4,700 req/s) |
| **Docker: Nginx + 3 servers**, cache on: browse / mixed | **4,000 req/s / 2,250 actions/s** (lower than one server: all share one laptop's CPU) |
| **Race:** 300 users at once on the same seat / 3-seat set / overlapping pairs (1 server and 3 servers) | exactly 1 winner per seat, 0 errors; **SQL 0/0/0** |
| **Same request 50× with one Idempotency-Key** (1 and 3 servers) | exactly **1 booking** |
| **Soak:** 30 min mixed load at 4,500 actions/s | 8.8 million requests, **0 errors**, SQL 0/0/0, memory flat |
| **Failover:** stop 1 of 3 servers for 30 s at 2,000 req/s | **0 failed of 359,931** requests (Nginx retried on the others) |
| Cache effect at one fixed rate (3,250 req/s) | read p95 0.34 ms vs 1.36 ms; Postgres CPU 0% vs 100% |
| **Correctness overall** | ~1.7 million hold requests: **0 double-booked seats, 0 partial bookings, 0 orphan seats** in all 10 SQL checks |

Bottlenecks: the API's single JavaScript core (cache on), the database (cache off), the whole laptop CPU (Docker).
Real-user estimate (Little's Law, one request per person every 5 s, checked by a test to 0.01%): **≈ 62,000
browsing / ≈ 46,000 mixed** on one server: an estimate, not a measurement. Older Stage 4 record:
[loadtest/stage4-2026-12-11/RESULTS.md](loadtest/stage4-2026-12-11/RESULTS.md).

---

## Project structure

```
backend/
  src/
    config/       environment loading
    db/           connection pool, migrations, seed script
    routes/       URL → controller mapping
    controllers/  read request, call service, send response
    services/     business logic (holds, bookings, payments)
    middleware/   auth, validation, idempotency, rate limit, errors
    jobs/         expire holds, reconcile payments
    realtime/     Socket.IO + Postgres LISTEN for seat changes
    utils/        state machine, shared lazy-expiry rule
  tests/          incl. concurrency + cache tests
  Dockerfile
frontend/         React (Vite) app — see frontend/README.md
prototype/        clickable design prototype the frontend was built from (sample data, no API)
docker/           Nginx config + image
docker-compose.yml
loadtest/         k6 scripts, SQL proof, results
docs/             design docs and study notes
```

---

## Run everything with Docker (Nginx + 3 APIs + Postgres + Redis)

Needs Docker Desktop.

```bash
cp .env.example backend/.env    # set JWT_SECRET (and Razorpay test keys for payments)
docker compose up --build -d    # → http://localhost:8080
docker compose ps               # all services healthy?
docker compose down             # stop (data kept; `down -v` wipes it)
```

## Setup without Docker (macOS)

Prerequisites: Node 20+, PostgreSQL 16, git. Redis is optional (cache + shared rate limits).
Payments need your own Razorpay **test-mode** keys in `backend/.env` (never commit that file).

```bash
brew install postgresql@16 redis
brew services start postgresql@16
brew services start redis
createdb ticketing_dev
createdb ticketing_test
cp .env.example backend/.env   # then edit DATABASE_URL user and JWT_SECRET

cd backend
npm install
npm run migrate          # create tables in ticketing_dev
npm run migrate:test     # create tables in ticketing_test
npm run seed             # sample movies, theatres, shows (7 days, kept topped up hourly) + demo user
npm run dev              # API on http://localhost:3000 (restarts on file change)

# in a second terminal: the web app
cd frontend
npm install
npm run dev              # app on http://localhost:5173
```

Demo login (test data from the seed script): `demo@example.com` / `demo12345`.

| Command | Does |
|---|---|
| `npm run dev` | start API with auto-restart |
| `npm start` | start API |
| `npm run migrate` / `migrate:down` | apply / undo migrations |
| `npm run seed` | wipe dev DB and load sample data |
| `npm test` | run all tests (uses `ticketing_test`) |
| open `http://localhost:3000/dev/` | dev-only checkout test page (login → seats → Razorpay test payment) |

---

## Documentation

| File | What's in it |
|---|---|
| [requirements](docs/requirements.md) | What the system must do (v1 vs later) |
| [architecture](docs/architecture.md) | Components and step-by-step flows |
| [decisions](docs/decisions.md) | Every design decision, alternatives, trade-offs |
| [database](docs/database.md) | Tables, constraints, indexes and why |
| [state-machines](docs/state-machines.md) | Seat and booking states |
| [api](docs/api.md) | Endpoints, requests, responses, errors |
| [edge-cases](docs/edge-cases.md) | Problem → fix → file → test |
| [payments](docs/payments.md) | Razorpay flow, both confirmation paths |
| [concepts](docs/concepts.md) | Full explanations of every concept (⭐ must-know list at the top) |
| [doubts](docs/doubts.md) | Every question I asked while building, and what we concluded |
| [glossary](docs/glossary.md) | Terms in plain words |
| [interview-notes](docs/interview-notes.md) | Likely questions with short answers |

---

## Tests and results

`npm test` (from `backend/`) runs 63 tests against a separate `ticketing_test` database in about 5 s.
Razorpay is replaced by an in-memory fake in tests (no network, no real keys).

| Guarantee | Test | Result |
|---|---|---|
| No double booking | 50 users hold the same seat at once | exactly **1** winner, 49 × 409 |
| No deadlocks | 30 users, overlapping 3-seat groups, random click order | only 201 / 409, no seat in two bookings |
| All or none | one seat of four taken | other three stay AVAILABLE |
| Idempotency | 10 identical requests at once | **1** booking |
| No IDOR | access another user's booking | 404, identical to a non-existent id |
| Payment confirmed once | browser path + 2 webhooks at the same moment | **1** confirmation, 0 refunds |
| No fake payments | forged signatures (browser + webhook) | 400, nothing changes |
| Late payment | hold expired, seat taken by someone else | booking REFUNDED, **1** refund |
| Refunds never lost | refund API down | REFUND_PENDING → retried → refunded once |

The tests were checked against broken code: without the `.sort()` the deadlock test fails
with real Postgres deadlocks; without the availability condition all 50 racers "win" the seat;
without the "already processed" check payments are processed twice; accepting any webhook
signature lets a forged webhook through — each time a test failed.

Load-test and capacity numbers: the "Load test results" section above and the
[Stage 5 report](loadtest/stage5-2026-12-14/REPORT.md).
