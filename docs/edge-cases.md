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
- **File:** backend/src/services/paymentService.js (`confirmBooking`), backend/src/services/refundService.js
- **Test:** `backend/tests/payments.test.js` — seats still free → CONFIRMED (EXPIRED → CONFIRMED); seat taken → REFUNDED + one refund; released before paying → refund; show started → refund.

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

### 8. Paid, then the tab closed / server crashed before saving
- **Fix:** webhook path + reconciliation job (asks Razorpay about orders still CREATED).
- **File:** backend/src/services/webhookService.js, backend/src/jobs/reconcilePayments.js
- **Test:** `payments.test.js` — "paid but no webhook and tab closed → reconciliation confirms".

### 9. Lost / duplicated webhooks, both paths at once
- **Fix:** `webhook_events` PK on event id (skip repeats); `confirmBooking()` idempotent by state (payment row locked, "already processed"); reconciliation for lost ones.
- **Test:** `payments.test.js` — redelivered event → duplicate; browser + 2 webhooks at the same moment → confirmed exactly once, no refund.
  *Proof the test works:* removing the "already processed" check makes 2 tests fail.

### 10. Fake "payment succeeded" request
- **Fix:** HMAC signature verification on both paths (constant-time compare); browser path also checks the order is mine and re-fetches the payment from Razorpay.
- **File:** backend/src/utils/signatures.js
- **Test:** `payments.test.js` — forged signature (browser and webhook) → 400, nothing changes; someone else's valid response → 404.
  *Proof the test works:* accepting any webhook signature makes the forged-webhook test fail.

### 11. Tampered amount
- **Fix:** amount computed from held seats on the server, never read from the browser; `confirmBooking()` compares the paid amount + currency with our record.
- **Test:** `payments.test.js` — order amount comes from the server; a ₹1 payment for a ₹400 order → AMOUNT_MISMATCH, not confirmed.

### 12. Cancel and confirm at the same moment
- **Fix:** both lock the booking row (`FOR UPDATE`); whichever is first wins. If the release wins, the payment that arrives after is refunded (REFUND_BOOKING_CLOSED).

### 16. Refund API fails
- **Fix:** REFUND_PENDING written in the decision transaction; reconciliation retries; before retrying it checks Razorpay's refunded amount so it never refunds twice.
- **Test:** `payments.test.js` — refund call fails → REFUND_PENDING → reconciliation → REFUNDED, exactly one refund.

### 13. Stale seat map
- **Fix:** Socket.IO live updates (stage 4); the atomic hold stays the final authority.

### 14. Seat hoarding / bots
- **Fix:** max 10 seats per booking (holdService), one pending hold per user per show (partial UNIQUE index), rate limiting: 10 holds/min per user, 20 login attempts/15 min per IP, 300 requests/15 min per IP (backend/src/middleware/rateLimit.js).

### 15. Traffic spike
- **Fix:** Redis cache for seat maps, horizontal scaling (stage 4).
