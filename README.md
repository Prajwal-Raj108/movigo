# Ticket Booking System (working name)

A movie ticket booking system in the style of BookMyShow: browse movies and shows,
pick seats on a seat map, hold them for a few minutes, pay with Razorpay (test mode),
and get a confirmed booking.

The focus is **how it is built**, not feature count: correct behaviour when many people
book the same seat at once, safe payments, and security against common attacks.

> Status: **Stage 3 (frontend) complete** — React app ("marquee.") on top of the booking API with
> atomic holds and Razorpay test-mode payments (browser + webhook confirmation, refunds,
> reconciliation), 51 passing backend tests. Next: Stage 4 (scaling).
> Run it: see [`frontend/README.md`](frontend/README.md).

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

Full list with scenarios and tests: [`docs/edge-cases.md`](docs/edge-cases.md).

---

## Tech stack

Node.js + Express · PostgreSQL (raw SQL via `pg`) · Razorpay test mode · JWT + bcrypt ·
React + Vite, plain CSS · Redis + Socket.IO + Docker + Nginx + k6 (stage 4).
Reasons for each choice: [`docs/decisions.md`](docs/decisions.md).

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
    utils/        state machine, shared lazy-expiry rule
  tests/          incl. concurrency tests
docs/             design docs and study notes
```

---

## Setup (macOS)

Prerequisites: Node 20+, PostgreSQL 16, git.

```bash
brew install postgresql@16
brew services start postgresql@16
createdb ticketing_dev
createdb ticketing_test
cp .env.example backend/.env   # then edit DATABASE_URL user and JWT_SECRET

cd backend
npm install
npm run migrate          # create tables in ticketing_dev
npm run migrate:test     # create tables in ticketing_test
npm run seed             # sample movies, theatres, shows + demo user
npm run dev              # API on http://localhost:3000 (restarts on file change)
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

`npm test` (from `backend/`) runs 50 tests against a separate `ticketing_test` database in about 5 s.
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

Load-test numbers (stage 4) will be recorded here.
