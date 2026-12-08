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
3. Middleware: verify JWT → validate body → idempotency check.
4. `holdService`: **sort seat ids**, `BEGIN`, create booking (`PAYMENT_PENDING`),
   for each seat run the **conditional atomic UPDATE** (AVAILABLE or expired-HELD → HELD).
5. Any rowCount 0 → `ROLLBACK` → **409** "some seats were taken".
   All succeeded → compute amount from seat prices → `COMMIT` → return booking id,
   amount, expiresAt.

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
- **expireHolds** (~every 30 s): expired holds → AVAILABLE, their bookings → EXPIRED.
  Tidiness only; lazy expiry guarantees correctness.
- **reconcilePayments** (stage 2): bookings stuck in PAYMENT_PENDING with an order →
  ask Razorpay → confirm / refund / expire.

### 5. Cancel
`UPDATE bookings SET status='CANCELLED' WHERE id=$1 AND user_id=$2 AND status='CONFIRMED'`
→ seats back to AVAILABLE in the same transaction. 0 rows → 404.
