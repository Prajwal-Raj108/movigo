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
- **Test:** 50 concurrent holds on one seat → exactly 1 success, 49 × 409. *(planned)*

### 2. Partial multi-seat hold
- **Scenario:** user wants seats 1–4; seat 4 was taken 1 ms ago → user ends up with 3 useless seats blocked for 5 min.
- **Fix:** one transaction; any rowCount 0 → ROLLBACK all. (D-005)
- **File:** backend/src/services/holdService.js
- **Test:** pre-hold seat 4, request 1–4 → 409 and seats 1–3 still AVAILABLE. *(planned)*

### 3. Deadlock
- **Scenario:** A holds [5,6], B holds [6,5] concurrently; A locks 5, B locks 6, each waits for the other forever.
- **Fix:** sort seat ids before locking. (D-006)
- **File:** backend/src/services/holdService.js
- **Test:** many concurrent overlapping groups in random click order → no deadlock error, every request finishes with success or 409. *(planned)*

### 4. Abandoned holds
- **Scenario:** user holds seats and closes the tab; seats would stay HELD forever.
- **Fix:** `hold_expires_at` + lazy expiry in every query + cleanup job. (D-007)
- **File:** backend/src/utils/availability.js (lazy rule), backend/src/jobs/expireHolds.js (cleanup every 30 s)
- **Test:** set `hold_expires_at` in the past → seat map shows AVAILABLE and another user can hold it. *(planned)*

### 5. Payment after the hold expired
- **Scenario:** user pays at minute 6; seat may have gone to someone else.
- **Fix:** `confirmBooking()` checks per seat: still ours → BOOKED; expired but free → take it; taken → auto refund. (D-010)
- **File:** services/paymentService.js *(planned, stage 2)*
- **Test:** expire hold, let another user take a seat, then confirm → booking REFUNDED. *(planned)*

### 6. Duplicate requests
- **Scenario:** double-click, or retry after a lost response → second booking / second charge.
- **Fix:** `Idempotency-Key` + UNIQUE table. (D-008)
- **File:** backend/src/middleware/idempotency.js
- **Test:** same key sent twice (and twice concurrently) → one booking, same response. *(planned)*

### 7. Unauthorized actions (IDOR) and enumeration
- **Scenario:** A sends `POST /api/bookings/<B's id>/cancel` from Postman.
- **Fix:** `AND user_id = $2` from JWT in every query; 404 for missing and not-yours; UUID ids. (D-009)
- **File:** backend/src/services/bookingService.js (every query has `user_id = $userId` from the JWT; `lockOwnBooking`)
- **Test:** A cancels B's booking → 404, booking unchanged; response identical to a random UUID. *(planned)*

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
