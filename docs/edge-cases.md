# Edge Cases

Each problem: **scenario → fix → where in code → test that proves it.**
"File" and "Test" are filled in as the code is written (*planned* until then).
Full explanations: [concepts.md](concepts.md).

---

## Version 1 — core correctness

### 1. Double booking (race condition)
- **Scenario:** A and B click seat 5 at the same instant. Both read AVAILABLE, both write
  HELD, both go to payment.
- **Fix:** one conditional atomic `UPDATE ... WHERE status = 'AVAILABLE'`; rowCount 0 → 409. (D-003)
- **File:** backend/src/services/holdService.js
- **Test:** `backend/tests/concurrency.test.js` — 50 users race for one seat → exactly 1 × 201, 49 × 409 SEATS_TAKEN.
  *Proof the test works:* removing the availability condition from the UPDATE makes all 50 "win" → test fails.

### 2. Partial multi-seat hold
- **Scenario:** user wants seats 1–4; seat 4 was taken 1 ms ago → user ends up with 3 useless seats blocked for 5 min.
- **Fix:** one transaction; any rowCount 0 → ROLLBACK all. (D-005)
- **File:** backend/src/services/holdService.js
- **Test:** `backend/tests/holds.test.js` — "all or none": seat 4 taken → 409, seats 1–3 still AVAILABLE, no booking row left.

### 3. Deadlock
- **Scenario:** A holds [5,6], B holds [6,5] concurrently; A locks 5, B locks 6, each waits for the other forever.
- **Fix:** sort seat ids before locking. (D-006)
- **File:** backend/src/services/holdService.js
- **Test:** `backend/tests/concurrency.test.js` — 30 users, 3 random seats each out of 6, shuffled click order → only 201/409, no seat in two bookings.
  *Control experiment* in the same file: two raw transactions locking in opposite order → Postgres raises deadlock `40P01`.
  *Proof the test works:* removing the `.sort()` makes it fail with 500s (deadlocks) in 3 of 3 runs.

### 4. Abandoned holds
- **Scenario:** user holds seats and closes the tab; seats would stay HELD forever.
- **Fix:** `hold_expires_at` + lazy expiry in every query + cleanup job. (D-007)
- **File:** backend/src/utils/availability.js (lazy rule), backend/src/jobs/expireHolds.js (cleanup every 30 s)
- **Test:** `backend/tests/holds.test.js` (lazy expiry: expired hold shown AVAILABLE and re-holdable before any cleanup), `backend/tests/expireHolds.test.js` (job frees only expired holds, idempotent, `SKIP LOCKED` never waits).

### 5. Payment after the hold expired
- **Scenario:** user pays at minute 6; seat may have gone to someone else.
- **Fix:** `confirmBooking()` checks per seat: still ours → BOOKED; expired but free → take it; taken → auto refund. (D-010)
- **File:** services/paymentService.js *(planned, stage 2)*
- **Test:** expire hold, let another user take a seat, then confirm → booking REFUNDED. *(planned)*

### 6. Duplicate requests
- **Scenario:** double-click, or retry after a lost response → second booking / second charge.
- **Fix:** `Idempotency-Key` + UNIQUE table. (D-008)
- **File:** backend/src/middleware/idempotency.js
- **Test:** `backend/tests/idempotency.test.js` — retry replays the same response; 10 identical requests at once → 1 booking; different body → 422; keys per user.

### 7. Unauthorized actions (IDOR) and enumeration
- **Scenario:** A sends `POST /api/bookings/<B's id>/cancel` from Postman.
- **Fix:** `AND user_id = $2` from JWT in every query; 404 for missing and not-yours; UUID ids. (D-009)
- **File:** backend/src/services/bookingService.js (every query has `user_id = $userId` from the JWT; `lockOwnBooking`)
- **Test:** `backend/tests/bookings.test.js` — GET / release / cancel someone else's booking → 404 with a body identical to a random UUID; booking unchanged.

---

## Later — scale and robustness

### 8. Paid, then server crashed before saving
- **Fix:** webhook path + reconciliation job. *(stage 2)*

### 9. Lost / duplicated webhooks
- **Fix:** `webhook_events` PK on event id (skip repeats); reconciliation for lost ones. *(stage 2)*

### 10. Fake "payment succeeded" request
- **Fix:** HMAC signature verification on both paths. *(stage 2)*

### 11. Tampered amount
- **Fix:** amount computed from held seats on the server; never read from the browser. *(stage 2)*

### 12. Cancel and confirm at the same moment
- **Fix:** both are conditional updates on the booking row; first wins, second rejected cleanly.

### 13. Stale seat map
- **Fix:** Socket.IO live updates (stage 4); the atomic hold stays the final authority.

### 14. Seat hoarding / bots
- **Fix:** max 10 seats per booking (holdService), one pending hold per user per show (partial UNIQUE index), rate limiting: 10 holds/min per user, 20 login attempts/15 min per IP, 300 requests/15 min per IP (backend/src/middleware/rateLimit.js).

### 15. Traffic spike
- **Fix:** Redis cache for seat maps, horizontal scaling (stage 4).
