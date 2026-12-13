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
- **Fix (stage 3):** the map refreshes every 20 s and on tab focus; a picked seat that turns out to be
  taken is dropped with a message; on Buy, 409 SEATS_TAKEN highlights the lost seat (`details.seatId`)
  and reloads. The atomic hold stays the final authority.
- **Fix (stage 4):** live seat map: a trigger NOTIFY on every seat change → every server clears the
  cached map and pushes `{seats:[{id,status}]}` to the show's Socket.IO room (D-064).
- **Test:** `backend/tests/cache.test.js` ("live: a browser watching the show receives the change"),
  and in the browser: another user's hold turned A1–A3 "on hold" in an open page instantly.
- **File:** frontend/src/pages/Seats.jsx
- **Test:** manual browser test (2026-12-09): picked G6+G7, another user held G6 via the API, pressed Buy
  → G6 flashed red, G7 kept, message shown.

### 14. Seat hoarding / bots
- **Fix:** max 10 seats per booking (holdService), one pending hold per user per show (partial UNIQUE index), rate limiting: 10 holds/min per user, 20 login attempts/15 min per IP, 300 requests/15 min per IP (backend/src/middleware/rateLimit.js).

### 15. Traffic spike
- **Fix:** Redis cache (D-060) + 3 servers behind Nginx (D-065, D-066); rate-limit counters shared in Redis (D-061).
- **Test:** `loadtest/` (k6): 300-user race with 0 double bookings proven by SQL; cache +47% throughput at the same fixed load (loadtest/stage4-2026-12-11/RESULTS.md; no capacity/stress test yet).

### 27. Stale cache after a seat change
- **Scenario:** seat map cached; someone holds a seat; viewers would see it as free for up to the TTL.
- **Fix:** trigger NOTIFY (delivered after COMMIT) → delete the key, again ~1 s later; 60 s TTL safety net (D-060, D-064).
- **Test:** `cache.test.js`: without the listener the map is stale (shows why); with it, the key is gone and the map is fresh.
  *Proof the test works:* removing the invalidate call makes the test fail.

### 28. Hold expires while the seat map is cached
- **Fix:** the cache stores `holdExpiresAt`; the lazy-expiry rule runs on every read (D-060).
- **Test:** `cache.test.js` "lazy expiry is applied to CACHED seat maps".
  *Proof the test works:* serving the raw cached status makes it fail.

### 29. Rolled-back hold announced to viewers
- **Fix:** NOTIFY is transactional: a rolled-back transaction's notifications are never delivered.
- **Test:** `cache.test.js` "a rolled-back hold (all or none) announces nothing".

### 30. Redis down
- **Fix:** fail fast, fall back to Postgres; health "degraded" (200); rate limits fail open (D-059, D-061, D-063).
- **Test:** manual: Redis stopped → API answered in ms, health `degraded`, reconnected by itself when Redis returned.

### 31. Rate limits multiplied / one shared limit behind a load balancer
- **Fix:** counters in Redis (shared); `trust proxy` = 1 hop for the real client IP (D-061, D-062).

### 32. Sample shows run out (the app shows "no shows" a few days after seeding)
- **Fix:** `scheduleShows` job (api1 only, at start-up + hourly) inserts missing shows for the next 7 days;
  insert-only, `UNIQUE(screen_id, starts_at)` + `ON CONFLICT DO NOTHING` → idempotent even when two runs race;
  past slots skipped; never touches existing shows or bookings. Off with `AUTO_SCHEDULE_SHOWS=false` (D-069).
- **File:** `backend/src/jobs/scheduleShows.js` · **Test:** `tests/scheduleShows.test.js` (7 days, future only,
  prices, second run = 0, two parallel runs = no duplicates, existing bookings untouched).

---

## Stage 3 — frontend handling

The backend guarantees correctness; these make sure the **UI uses those guarantees correctly**.
Tested by hand in the browser (2026-12-09) unless noted. Explanations: concepts.md §37.

### 17. Network drop / 5xx while holding or creating a payment order
- **Scenario:** Wi-Fi drops after Buy. Did the hold happen? Unknown.
- **Fix:** automatic retry with backoff + jitter, re-sending the **same Idempotency-Key**: the server
  runs the action at most once and replays the saved answer. 4xx answers are never retried. (D-054)
- **File:** frontend/src/lib/api.js

### 18. Same selection, new click / double-click
- **Fix:** the key is tied to the user's intent ("hold THESE seats"): same seats → same key; new seats
  or a definite server answer → new key. The button is disabled while waiting (UX only). (D-055)
- **File:** frontend/src/pages/Seats.jsx

### 19. User already holds seats for this show
- **Scenario:** user comes back to the seat map and picks again → 409 ACTIVE_HOLD_EXISTS.
- **Fix:** dialog showing the held seats: "Pay for those instead" or "Release them & hold these".
- **Test:** browser: held E6+E7, then picked F6+F7 → dialog → release & hold → checkout for F6+F7.

### 20. User leaves after holding and comes back later
- **Fix:** checkout is `/checkout/:bookingId` and loads from the API; My tickets lists pending
  holds with a live timer and **Pay** (the same Razorpay order is reused) / **Release**.
- **File:** frontend/src/pages/Checkout.jsx, Bookings.jsx

### 21. Hold runs out on the checkout page
- **Fix:** timer at 0 or 409 HOLD_EXPIRED → "your hold ran out" + pick seats again. If they had
  already paid, the backend confirms (seats free) or refunds; the page says so.

### 22. Payment fails inside Razorpay
- **Fix:** message "payment failed, your seats are still held"; Razorpay lets the user retry on the
  same order (D-019).

### 23. Paid, but the verify call fails or is slow
- **Fix:** the booking page polls `GET /api/bookings/:id` every 2 s for up to 60 s ("Confirming your
  payment"), then "safe to leave: confirmed automatically or refunded". The webhook path confirms it.
- **File:** frontend/src/pages/Booking.jsx

### 24. Session (JWT) expires in the middle of something
- **Fix:** any 401 with a token → token dropped → login modal opens on the same page with "Your
  session expired"; after sign-in, the interrupted action continues. (D-053)
- **Test:** browser: replaced the token with an invalid one on My tickets, pressed refresh → modal shown.

### 25. Signed out and pressing Buy
- **Fix:** the login modal opens; after a successful sign-in the hold request is sent with the same selection.
- **Test:** browser: signed out → E6+E7 → Buy → wrong password (error shown) → right password → checkout.

### 26. Show already started / sold out
- **Fix:** sold-out times shown as "Sold out" (not clickable); a started show's seat map is read-only;
  the backend still rejects with 422 SHOW_STARTED.
