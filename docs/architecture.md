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

### Stage 4 (scaling) — built
```
 Browser ──HTTP + WebSocket──▶ Nginx :8080  (serves React, load-balances /api and /socket.io)
                                 ├──▶ api1 (runs the jobs) ─┐
                                 ├──▶ api2 ─────────────────┼──▶ PostgreSQL (truth)
                                 └──▶ api3 ─────────────────┘        │  trigger: NOTIFY seat_changes
                                        │   ▲      ▲                  │  (after COMMIT)
                                        │   │      └──── LISTEN ──────┘  every server hears every change
                                        ▼   │
                                       Redis  (cache-aside + shared rate-limit counters)
 Razorpay ──▶ ngrok ──▶ Nginx (webhooks reach any server)
```
Rule: **Redis makes it fast; Postgres makes it correct, and Postgres also announces changes.**
Holds, bookings and payments always go to Postgres. A seat change: transaction COMMITs → trigger's
NOTIFY → every server: delete `cache:seatmap:<show>` + emit to Socket.IO room `show:<show>`.

## Backend layers
| Layer | Job | Example |
|---|---|---|
| routes | URL + method → controller, attach middleware | `POST /api/shows/:id/holds` |
| middleware | cross-cutting checks | auth (JWT), validate (zod), idempotency, rate limit, errors |
| controllers | read request, call service, send response | `holdController.create` |
| services | business logic, transactions | `holdService.holdSeats()` |
| db | connection pool, migrations, seed | `pool.js` |
| jobs | periodic work | `expireHolds.js`, `reconcilePayments.js`, `scheduleShows.js` |
| utils | shared rules | `stateMachine.js`, `availability.js` |

Servers are **stateless**: no sessions, timers or locks in memory. Anything shared lives
in Postgres (or Redis in stage 4).

## Frontend layers (stage 3, `frontend/src`)
| Layer | Job | Example |
|---|---|---|
| pages | one screen each; load data, handle that screen's errors | `Seats.jsx` (hold), `Checkout.jsx` (Razorpay) |
| components | shared UI | `Cinema.jsx` (popcorn, poster, seat), `Layout.jsx` (header, login), `Feedback.jsx` (loading, error, dialog, toast) |
| store | app-wide state only: user, city, movie list, login modal, toast | `store.jsx` |
| lib | talking to the server, formatting | `api.js` (the ONE fetch wrapper), `format.js` (₹, IST), `useApi.js`, `razorpay.js` |

Rule: **the frontend never owns important data.** Bookings, seat status and amounts are
always read from the API; the URL carries the booking id (`/checkout/:id`), so refresh, a new
tab or coming back later all work. Details: concepts.md §37, frontend/README.md.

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
- **scheduleShows** (at start-up, then hourly, `backend/src/jobs/scheduleShows.js`): demo data. Inserts the
  missing shows (3 a day per screen, movies rotating) + their show_seats for the next 7 days in ONE statement;
  `ON CONFLICT (screen_id, starts_at) DO NOTHING` makes it idempotent. The seed uses the same function.
  Off with `AUTO_SCHEDULE_SHOWS=false`. All jobs run only where `ENABLE_JOBS=true` (api1).

### 5. Release and cancel (`backend/src/services/bookingService.js`)
One transaction: `SELECT ... FROM bookings WHERE id = $1 AND user_id = $2 FOR UPDATE` (not found
or not mine → 404) → check the transition (state machine) → update booking → free its seats
with `WHERE id IN (SELECT ... ORDER BY id FOR UPDATE)`. Lock order everywhere:
**booking row first, then seats in ascending id** — so nothing deadlocks with holds.

### 6. The same flows from the browser (stage 3)
1. **Seat map** `/show/:id/seats`: `GET /api/shows/:id` + `/seats`; refreshed every 20 s and on
   tab focus. Clicks only select seats locally (Design B).
2. **Buy** → not signed in? The login modal opens, and after sign-in the hold continues.
   `POST /api/shows/:id/holds` with an Idempotency-Key tied to this exact seat selection; on a
   network error / 5xx it retries automatically with the same key.
   - 201 → `/checkout/:bookingId`
   - 409 SEATS_TAKEN → that seat flashes red, is dropped from the selection, map reloads
   - 409 ACTIVE_HOLD_EXISTS → dialog: pay for the existing hold, or release it and hold these
3. **Checkout** `/checkout/:id`: `GET /api/bookings/:id` (anything but PAYMENT_PENDING → booking
   page). The timer comes from `expiresAt`. **Pay** → `POST …/payment-order` (key) + load Razorpay's
   script → popup. A failed attempt keeps the hold; **Release** → `DELETE …/hold`.
4. **Success handler** → `POST /api/payments/verify` → booking page with the popcorn ticket.
   If verify fails or is slow → booking page **polls** `GET /api/bookings/:id` every 2 s
   (up to 60 s) while the webhook confirms it.
5. **My tickets** `/bookings`: pending (timer, Pay, Release), upcoming (Cancel → refund), past.
   `paymentStatus` shows "refund in progress" vs "refunded".
6. **Any 401** with a token → token dropped, login modal on the same page.
