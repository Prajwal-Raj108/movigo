# State Machines

A state machine: something is in **exactly one state at a time** and can only move along
**allowed transitions**. Any other move is a bug and is rejected. (Full explanation:
[concepts.md §1](concepts.md#1-state-machines).)

Two rules for this project:
1. Allowed transitions are listed in **one lookup table** (`backend/src/utils/stateMachine.js`).
   Services read the current status under a row lock (`SELECT ... FOR UPDATE`) and call
   `assertBookingTransition(from, to)`; an invalid move → 409 INVALID_STATE.
2. Every transition in the database is a **conditional atomic UPDATE** whose `WHERE`
   includes the expected current state. The table documents the rules; the `WHERE`
   enforces them under concurrency.

---

## Seat state (table `show_seats`, one row per seat per show)

```
            hold (atomic)            confirm payment
AVAILABLE ───────────────▶ HELD ───────────────────▶ BOOKED
    ▲                       │                          │
    │   release / expiry    │                          │
    └───────────────────────┘                          │
    ▲               booking cancelled                  │
    └──────────────────────────────────────────────────┘
```

| From | To | Trigger | Guard in the `WHERE` |
|---|---|---|---|
| AVAILABLE | HELD | user holds seats | `status = 'AVAILABLE' OR (status = 'HELD' AND hold_expires_at < NOW())` |
| HELD | AVAILABLE | user releases | booking owned by me (`user_id` in query), seats `WHERE booking_id = this AND status = 'HELD'` |
| HELD | AVAILABLE | expiry (cleanup job) | `status = 'HELD' AND hold_expires_at < NOW()` |
| HELD | BOOKED | payment confirmed | `booking_id = this booking` (or expired-but-free → re-take atomically) |
| BOOKED | AVAILABLE | booking cancelled | `booking_id = this booking AND status = 'BOOKED'` |

**Lazy expiry:** a row may still say HELD after its deadline. Every read and write
treats `HELD AND hold_expires_at < NOW()` as AVAILABLE. This rule lives in one helper
(`backend/src/utils/availability.js`). The cleanup job (`backend/src/jobs/expireHolds.js`)
later stores the change: HELD → AVAILABLE and the booking PAYMENT_PENDING → EXPIRED.

```js
// backend/src/utils/stateMachine.js
const seatTransitions = {
  AVAILABLE: ["HELD"],
  HELD: ["BOOKED", "AVAILABLE"],
  BOOKED: ["AVAILABLE"],
};
```

---

## Booking state (table `bookings`)

```
                  ┌──▶ CONFIRMED ──▶ CANCELLED
                  │
PAYMENT_PENDING ──┼──▶ EXPIRED    (hold ran out, no payment)
                  ├──▶ FAILED     (payment definitively failed)
                  ├──▶ REFUNDED   (paid, but seats were taken → auto refund)
                  └──▶ CANCELLED  (user released the hold before paying)
```

| From | To | Trigger |
|---|---|---|
| PAYMENT_PENDING | CONFIRMED | `confirmBooking()` — all seats secured |
| PAYMENT_PENDING | EXPIRED | cleanup job — hold expired, no payment |
| PAYMENT_PENDING | FAILED | payment failed and the hold was given up (see D-019) |
| PAYMENT_PENDING | REFUNDED | paid late, a seat was taken by someone else → refund |
| EXPIRED | CONFIRMED | a captured payment arrives late and every seat is still free (`confirmBooking()` only) |
| EXPIRED | REFUNDED | a captured payment arrives late but a seat was taken → automatic refund |
| PAYMENT_PENDING | CANCELLED | user releases the hold (`DELETE /api/bookings/:id/hold`); if the hold had already expired it becomes EXPIRED instead |
| CONFIRMED | CANCELLED | user cancels, allowed until 60 min before the show (D-021) |

Terminal states: FAILED, REFUNDED, CANCELLED. EXPIRED is terminal unless a verified payment arrives (D-039).

### Payment state (table `payments`)
```
CREATED ──captured──▶ CAPTURED ──cancel──▶ REFUND_PENDING ──refund API ok──▶ REFUNDED
   └──captured, but seats lost / booking closed / show started──▶ REFUND_PENDING
```
REFUND_PENDING is the outbox (D-042): the refund is owed; the reconciliation job retries until REFUNDED.

```js
const bookingTransitions = {
  PAYMENT_PENDING: ["CONFIRMED", "EXPIRED", "FAILED", "REFUNDED", "CANCELLED"],
  CONFIRMED: ["CANCELLED"],
  EXPIRED: ["CONFIRMED", "REFUNDED"], // late payment only
  FAILED: [], REFUNDED: [], CANCELLED: [],
};
```

**Conflicting actions** (cancel arrives while payment confirmation arrives): both are
conditional updates on the same row; whichever locks the row first wins, the other's
`WHERE status = ...` no longer matches → rejected cleanly.
