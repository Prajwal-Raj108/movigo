# Architecture

## Components

### Version 1 (stages 1–3)
```
 Browser (React)  ──HTTP/JSON──▶  Express server  ──SQL──▶  PostgreSQL
       │                              │   ▲                (source of truth)
       │ Razorpay checkout popup      │   │ webhook (server → server)
       ▼                              ▼   │
                 Razorpay (test mode) ────┘
```

### Stage 4 (scaling)
```
 Browsers ──HTTP + WebSocket──▶ Nginx (load balancer)
                                  ├──▶ Express #1 ─┐
                                  ├──▶ Express #2 ─┼──▶ PostgreSQL (truth)
                                  └──▶ Express #3 ─┘
                                         │  ▲
                                         ▼  │
                                        Redis  (cache + pub/sub between servers)
```
Rule: **Redis makes it fast and live; Postgres makes it correct.** Holds, bookings and
payments always go to Postgres.

## Backend layers
| Layer | Job | Example |
|---|---|---|
| routes | URL + method → controller, attach middleware | `POST /api/shows/:id/holds` |
| middleware | cross-cutting checks | auth (JWT), validate (zod), idempotency, rate limit, errors |
| controllers | read request, call service, send response | `holdController.create` |
| services | business logic, transactions | `holdService.holdSeats()` |
| db | connection pool, migrations, seed | `pool.js` |
| jobs | periodic work | `expireHolds.js`, `reconcilePayments.js` |
| utils | shared rules | `stateMachine.js`, `availability.js` |

Servers are **stateless**: no sessions, timers or locks in memory. Anything shared lives
in Postgres (or Redis in stage 4).

## Flows

### 1. Hold seats
1. User selects seats in the browser (no request), clicks **Proceed**.
2. `POST /api/shows/:id/holds { seatIds }` with JWT + `Idempotency-Key`.
3. Middleware: verify JWT → per-user rate limit → validate body (zod) → idempotency check.
4. `holdService.holdSeats()` (`backend/src/services/holdService.js`):
   - **sort seat ids**, check show exists and hasn't started, check all seats belong to it
   - `BEGIN`; mark the user's own *expired* pending booking for this show EXPIRED
   - INSERT booking `PAYMENT_PENDING` (partial UNIQUE index → 409 ACTIVE_HOLD_EXISTS)
   - for each seat in ascending id: **conditional atomic UPDATE** (available per the lazy rule → HELD)
5. Any rowCount 0 → throw → `ROLLBACK` → **409 SEATS_TAKEN**.
   All succeeded → insert booking_seats with prices → amount = sum → `COMMIT` → return booking.

### 2. Pay (stage 2)
1. `POST /api/bookings/:id/payment-order` → server computes amount from the held seats,
   creates a Razorpay order, **saves `razorpay_order_id`** before the user pays.
2. Browser opens Razorpay checkout with the order id and Key ID.
3. User pays (test card / `success@razorpay`).

### 3. Confirm — two paths, one function
- **Browser path:** checkout success handler → `POST /api/payments/verify` → verify HMAC
  signature with key secret → `confirmBooking()`.
- **Webhook path:** Razorpay → `POST /api/webhooks/razorpay` → verify
  `X-Razorpay-Signature` with webhook secret → insert event id into `webhook_events`
  (skip if seen) → `confirmBooking()` → return 2xx fast.

`confirmBooking()` (one transaction): lock booking row (`FOR UPDATE`) → already
CONFIRMED? return → for each seat (sorted): held by this booking → BOOKED; expired but
free → take it atomically; taken by someone else → refund via Razorpay, booking REFUNDED
→ otherwise CONFIRMED.

### 4. Background jobs
- **expireHolds** (every 30 s, `backend/src/jobs/expireHolds.js`): expired bookings → EXPIRED,
  expired seats → AVAILABLE, stale idempotency keys deleted; `ORDER BY id FOR UPDATE SKIP LOCKED`.
  Tidiness only; lazy expiry guarantees correctness.
- **reconcilePayments** (every 2 min, `backend/src/jobs/reconcilePayments.js`): (1) orders still
  CREATED for 2+ min (last 24 h) → ask Razorpay for the order's payments → a captured one →
  `confirmBooking()`; (2) payments REFUND_PENDING → retry the refund. Started only if Razorpay keys exist.

### 5. Release and cancel (`backend/src/services/bookingService.js`)
One transaction: `SELECT ... FROM bookings WHERE id = $1 AND user_id = $2 FOR UPDATE` (not found
or not mine → 404) → check the transition (state machine) → update booking → free its seats
with `WHERE id IN (SELECT ... ORDER BY id FOR UPDATE)`. Lock order everywhere:
**booking row first, then seats in ascending id** — so nothing deadlocks with holds.
