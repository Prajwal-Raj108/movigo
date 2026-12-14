# Decision Log

Every meaningful design decision: what we chose, what else we considered, why, and
what it costs. Newest at the bottom. "Files" lists where the decision lives in code
(filled in as code is written; *planned* until then).

---

## D-001: PostgreSQL over MongoDB
Alternatives: MongoDB
Why: the data is relational (users, shows, seats, bookings, payments all reference each
other → foreign keys + JOINs); confirming a booking changes several tables at once and
must be all-or-nothing (multi-table ACID transactions); the database itself enforces
rules (UNIQUE, FK, CHECK, NOT NULL) even if our code has a bug; bookings/payments
systems in industry are almost always relational; the user already knows MongoDB, so
SQL adds learning value. (Atomic single updates exist in both — not the deciding reason.)
Trade-off: schema changes need migrations; less flexible for unstructured data.
Files: backend/src/db/ (planned)

## D-002: PostgreSQL vs MySQL — either would work
Alternatives: MySQL
Why: both have ACID transactions, row locks, `SELECT ... FOR UPDATE`, constraints.
Postgres chosen for extras (better JSON / jsonb, PostGIS if we add location later).
The real choice was SQL vs MongoDB, not between SQL databases.
Trade-off: none significant.
Files: —

## D-003: Seat hold = one conditional atomic UPDATE
Alternatives: SELECT then UPDATE in app code; an in-memory lock in Node
Why: SELECT-then-UPDATE has a check-then-act gap → two requests both see AVAILABLE →
double booking. One `UPDATE ... WHERE status = 'AVAILABLE'` checks and changes in one
indivisible step; the row lock makes the second request wait and then see HELD
(rowCount 0 → "seat taken"). Node locks fail with multiple server instances (each has
its own memory); the database is the one shared place.
Trade-off: the logic lives partly in SQL, which must be read carefully.
Files: backend/src/services/holdService.js (planned)

## D-004: Design B — select seats locally, hold all on "Proceed"
Alternatives: Design A — hold a seat on every click
Why: Design A blocks seats while users are still deciding and invites hoarding.
Design B (like BookMyShow) sends no request on click; one request on Proceed.
Trade-off: a user may pick a seat someone else grabbed meanwhile and only learns at
Proceed ("some seats were taken, please reselect"). Acceptable; a live seat map
(stage 4) makes it rare.
Files: frontend (stage 3), backend/src/services/holdService.js (planned)

## D-005: Multi-seat hold in ONE transaction (all or none)
Alternatives: hold seats one by one, keep whatever succeeded
Why: holding 3 of 4 seats is useless to the user and blocks 3 seats for others for
5 minutes. In one transaction, if any seat's update returns rowCount 0 → ROLLBACK →
all seats back to AVAILABLE.
Trade-off: the transaction holds row locks slightly longer (a few ms per seat).
Files: backend/src/services/holdService.js (planned)

## D-006: Lock seats in sorted order (by id)
Alternatives: lock in click order; rely on Postgres deadlock detection
Why: overlapping groups locked in different orders (A: 5→6, B: 6→5) create a circular
wait = deadlock. Sorting means everyone only ever waits for a higher id than any they
hold, so no cycle can form (breaks the Coffman "circular wait" condition). Postgres
would detect a deadlock after ~1 s and kill one transaction, but that user gets an
error for no reason — prevent, don't detect.
Trade-off: one `.sort()`; none really.
Files: backend/src/services/holdService.js (planned)

## D-007: Hold expiry via timestamp + lazy check + cleanup job (no timers)
Alternatives: `setTimeout` per hold in Node
Why: in-memory timers are lost on restart (seats stuck HELD forever), live on only one
server, and pile up in memory. A stored `hold_expires_at` survives crashes and is
shared by all servers. Every query treats `HELD AND hold_expires_at < NOW()` as
available (lazy expiry → correctness); a node-cron job every ~30 s tidies stored data
(not needed for correctness, safe to run on several servers). General lesson: store
deadlines as data.
Trade-off: every query must remember the rule → it lives in ONE shared helper.
Files: backend/src/utils/availability.js, backend/src/jobs/expireHolds.js (planned)

## D-008: Idempotency keys for create-hold, payment-order, verify-payment
Alternatives: disable the button only
Why: double-clicks, retries after lost responses, and multiple tabs repeat actions.
Client sends one UUID per action in `Idempotency-Key`; the server stores it with a
UNIQUE constraint. First insert → process and save the response; conflict → return the
saved response (or "in progress"). UNIQUE also handles two identical requests at the
same instant. Disabling the button is UX only.
Trade-off: extra table and middleware; stored responses need cleanup eventually.
Files: backend/src/middleware/idempotency.js (planned)

## D-009: Ownership in every query, 404 for not-yours, UUID ids
Alternatives: check login only; check ownership and return 403
Why: login-only allows IDOR (cancel anyone's booking by changing the id). A separate
ownership check returning 403 vs 404 leaks which ids exist (enumeration). Putting
`AND user_id = $2` (user id from the JWT, never the request body) in the query makes
"doesn't exist" and "not yours" identical, and is one atomic query. UUIDs can't be
guessed or counted (sequential ids reveal how many bookings exist).
Trade-off: UUIDs are longer and slightly slower to index than integers — negligible here.
Files: backend/src/services/bookingService.js (planned)

## D-010: Both payment confirmation paths (browser + webhook) → one idempotent confirm
Alternatives: browser path only; webhook only
Why: browser-only loses bookings when the tab closes after paying; webhook-only leaves
the user staring at "processing…" (webhooks can be late). Both, calling the same
`confirmBooking()`, give instant feedback normally and a guaranteed booking always.
Whichever arrives first does the work; the second sees CONFIRMED and does nothing.
Trade-off: two code paths to secure (two different signatures).
Files: backend/src/services/paymentService.js (planned)

## D-011: Money as integer paise
Alternatives: decimal rupees in floats
Why: floats can't represent most decimals exactly (`0.1 + 0.2 = 0.30000000000000004`).
Integers are exact. Razorpay also works in paise.
Trade-off: convert to ₹ for display only.
Files: all `*_paise` columns (planned)

## D-012: All times in UTC (`timestamptz`)
Alternatives: store local IST time
Why: one unambiguous timeline for servers, DB, and Razorpay; convert to IST only for
display.
Trade-off: remember to convert in the UI.
Files: migrations (planned)

## D-013: `seats` (physical) vs `show_seats` (status per show)
Alternatives: a status column on `seats`
Why: seat A5 exists permanently but can be BOOKED for the 6 pm show and AVAILABLE for
9 pm. Status belongs to a show. Holds and atomic updates happen on `show_seats`.
Trade-off: one row per seat per show (more rows) — that's correct modelling.
Files: migrations (planned)

## D-014: Razorpay test mode instead of a fully mock gateway
Alternatives: fake payment endpoint we write ourselves
Why: test mode is the real Razorpay with the same APIs, popup, signatures and webhooks;
only the keys differ (`rzp_test_`). The code is production code. A mock teaches nothing
about signatures, webhooks or refunds.
Trade-off: needs an account, ngrok for webhooks in development.
Files: backend/src/services/paymentService.js (planned)

## D-015: JWT for stateless auth (bcrypt for passwords)
Alternatives: server-side sessions in memory; sessions in Redis
Why: any server can verify a JWT without a lookup → works behind a load balancer with
no shared session store. bcrypt is slow on purpose → hard to brute-force stolen hashes.
Trade-off: JWTs are hard to revoke before expiry → short expiry; refresh tokens later.
Files: backend/src/middleware/auth.js (planned)

## D-016: Docker only in stage 4
Alternatives: Docker from day one
Why: locally, Homebrew Postgres is simpler to start with; Docker earns its place when
we need Postgres + Redis + 3 servers + Nginx with one command.
Trade-off: local setup differs from the final Compose setup until stage 4.
Files: docker-compose.yml (stage 4)

## D-017: Raw SQL with `pg`, no ORM (at first)
Alternatives: Prisma, Sequelize, Knex
Why: the project's core is SQL behaviour (conditional updates, row locks, transactions).
An ORM hides exactly what the user needs to learn and explain.
Trade-off: more boilerplate; mapping rows by hand.
Files: backend/src/db/ (planned)

## D-018: Plain JavaScript, not TypeScript
Alternatives: TypeScript
Why: the user knows JS; focus stays on backend design. zod validates inputs at runtime.
Trade-off: fewer compile-time checks.
Files: —

## D-019: Payment failure keeps the hold (until cancel or expiry) — confirmed by user (Stage 1)
Alternatives: release seats immediately on failure
Why: Razorpay checkout lets the user retry on the same order while the hold is valid;
releasing at once would make them lose their seats over a declined card.
Trade-off: a failed payer keeps seats blocked for the rest of the 5 minutes.
Files: backend/src/services/paymentService.js (planned)

## D-020: Local Postgres 16 via Homebrew; separate test database
Alternatives: Postgres.app; one database for dev and tests
Why: Homebrew is already installed and is scriptable. Tests create/delete data freely,
so they get their own database (`ticketing_test`) and never touch dev data.
Trade-off: `postgresql@16` isn't on PATH by default (add
`/opt/homebrew/opt/postgresql@16/bin` to PATH).
Files: .env.example

## D-021: Booking rule defaults (confirmed by user at Stage 1 start)
Alternatives: other values
Why: hold **5 min** (enough to pay, short enough not to block others); **max 10 seats**
per booking; **one active hold per user per show** (anti-hoarding, enforced by a partial
UNIQUE index — see D-026); cancellation allowed until **60 min before the show** with a
full refund (refund itself in stage 2). All configurable in `.env`.
Trade-off: values are product choices, not technical ones.
Files: backend/src/config/index.js, .env.example

## D-022: Express 5 + a central error handler with one error format
Alternatives: Express 4 (needs try/catch or a wrapper in every async route)
Why: Express 5 forwards errors thrown in async handlers to the error middleware
automatically. Expected errors are `AppError(status, code, message)`; anything else is a
bug → logged, generic 500 (no internal details leak). Every error has the shape
`{ error: { code, message, details? } }` so the frontend handles them one way.
Trade-off: none significant.
Files: backend/src/utils/errors.js, backend/src/middleware/errorHandler.js

## D-023: Config validated at startup (zod) and read from one module
Alternatives: read `process.env` wherever needed
Why: a missing or invalid variable (e.g. short JWT secret) stops the server immediately
with a clear message, instead of failing on some later request. Tests automatically use
`TEST_DATABASE_URL`.
Trade-off: one more file.
Files: backend/src/config/index.js

## D-024: UUIDs for private objects, integer ids for catalog and show_seats
Alternatives: UUID everywhere; integers everywhere
Why: users, bookings and payments are private → UUIDs (not guessable/countable, D-009).
Movies, theatres, shows and seats are public anyway, so readable integer ids are fine.
`show_seats.id` is an integer so "lock in ascending id order" (D-006) is simple and cheap.
Trade-off: two id styles in the API.
Files: backend/src/db/migrations/*

## D-025: CHECK constraint keeps seat columns consistent with seat status
Alternatives: trust application code
Why: e.g. a HELD seat must have a holder, booking and expiry; an AVAILABLE seat must have
none. The DB refuses any row that breaks this, even if our code has a bug.
Trade-off: every seat UPDATE must set/clear all related columns together (good discipline).
Files: backend/src/db/migrations/1765200000002_bookings.js

## D-026: "One pending hold per user per show" via a partial UNIQUE index
Alternatives: check in code with a SELECT first
Why: a SELECT-then-INSERT check has the same check-then-act race as double booking (two
tabs, same user). `UNIQUE (user_id, show_id) WHERE status = 'PAYMENT_PENDING'` makes the
database reject the second one atomically.
Trade-off: an old pending booking whose hold expired must be marked EXPIRED before the
user can hold again — the hold service does that first, in the same transaction.
Files: backend/src/db/migrations/1765200000002_bookings.js, backend/src/services/holdService.js

## D-027: updated_at maintained by a trigger
Alternatives: set `updated_at = NOW()` in every UPDATE
Why: a query can't forget it.
Trade-off: a little "hidden" behaviour in the DB (documented in database.md).
Files: backend/src/db/migrations/1765200000001_catalog.js

## D-028: node-pg-migrate with raw-SQL migrations, run through our own `migrate.js`
Alternatives: one big schema.sql; an ORM's migrations
Why: versioned, ordered, reversible (`down`), and the DB records which ran. Raw SQL inside
keeps the schema readable. `migrate.js` reuses our config, so tests migrate the test DB.
Trade-off: none significant.
Files: backend/src/db/migrate.js, backend/src/db/migrations/

## D-029: Login errors don't reveal which emails exist
Alternatives: "no such user" vs "wrong password" messages
Why: different messages (or different response times) let an attacker test which emails
have accounts. Login returns the same 401 for both, and compares against a dummy bcrypt
hash when the email doesn't exist, so the timing is the same too. (Register still says
EMAIL_TAKEN — an accepted, common trade-off for usability; rate limiting limits probing.)
Trade-off: slightly less helpful message for users who mistype their email.
Files: backend/src/services/authService.js

## D-030: JWT details — `sub` claim, HS256 pinned, 1 h expiry, user id only in payload
Alternatives: put name/email/roles in the token; accept any algorithm
Why: the payload is readable by anyone (not encrypted), so it holds only the user id.
Verification pins `algorithms: ["HS256"]` so a token can't pick a weaker/none algorithm.
Short expiry limits damage from a stolen token (refresh tokens: later).
Trade-off: users log in again after 1 h for now.
Files: backend/src/middleware/auth.js

## D-031: Lazy-expiry rule as one shared SQL-fragment helper
Alternatives: a SQL VIEW; copy the condition into each query
Why: `utils/availability.js` exports `seatIsAvailable(alias)` (for WHERE) and
`effectiveSeatStatus(alias)` (for SELECT). Every query — seat map, available-seat counts,
holds — uses these, so none can forget the rule. A VIEW would work for reads but not for the
conditional UPDATE used by holds. The alias is a constant from our code, never user input,
so building SQL text this way is safe (all user values still go through `$1` parameters).
Trade-off: string-built SQL fragments need that rule kept in mind.
Files: backend/src/utils/availability.js, services/catalogService.js, services/holdService.js

## D-032: `date` filter means an IST calendar day, converted to a UTC range in SQL
Alternatives: filter by UTC date; `starts_at::date = $1`
Why: users think in IST. `[date 00:00 IST, next day 00:00 IST)` converted to UTC instants
keeps the comparison on the raw `starts_at` column, so the `(movie_id, starts_at)` index
can be used (wrapping the column in a function would prevent that).
Trade-off: hard-coded Asia/Kolkata for now (single-country app).
Files: backend/src/services/catalogService.js

## D-033: Idempotency details — per-user keys, request hash, 4xx saved, 5xx forgotten
Alternatives: global keys; save only successes
Why: keys are UNIQUE per (user, key) so users can't collide or read each other's results.
A hash of method + path + body detects a key reused for a different request (client bug →
422). The response is saved before it is sent, so an immediate retry already sees it.
4xx answers (e.g. SEATS_TAKEN) are saved: the same action retried gets the same answer; a
new selection is a new action with a new key. 5xx answers are not saved (key deleted) so a
retry after a server failure can run again — safe, because the transaction rolled back.
Trade-off: a crash between INSERT and save leaves a key IN_PROGRESS; the cleanup job removes
stale IN_PROGRESS keys after a few minutes (step 8).
Files: backend/src/middleware/idempotency.js

## D-034: Hold transaction order — booking row first, then seats ascending
Alternatives: lock seats first, insert booking at the end
Why: inserting the booking first means the "one pending hold per user per show" check
happens before any seat is locked, so a user racing with themselves fails fast without
blocking seats. A consistent lock order everywhere (booking → seats in ascending id) is what
keeps release, cancel, confirm and the cleanup job from deadlocking with holds.
Trade-off: none significant.
Files: backend/src/services/holdService.js

## D-035: Releasing a hold sets the booking to CANCELLED (or EXPIRED if already expired)
Alternatives: a separate RELEASED state; delete the booking row
Why: keeps the state machine small — CANCELLED means "the user gave it up", before or
after paying. If the hold had already run out, EXPIRED is the true reason. Rows are never
deleted, so history stays complete.
Trade-off: CANCELLED covers two situations; `updated_at` + payment rows tell them apart.
Files: backend/src/services/bookingService.js, backend/src/utils/stateMachine.js

## D-036: Release and cancel lock the booking row, then its seats in ascending id order
Alternatives: one plain `UPDATE show_seats ... WHERE booking_id = $1`
Why: a plain multi-row UPDATE locks rows in whatever order Postgres scans them, which could
deadlock with a hold locking the same seats in ascending order. `WHERE id IN (SELECT ...
ORDER BY id FOR UPDATE)` takes the locks in ascending order. The booking row is read with
`FOR UPDATE` first, so its status can't change between the state check and the update
(e.g. a payment confirmation arriving at the same moment — whichever locks first wins).
Trade-off: slightly more complex SQL.
Files: backend/src/services/bookingService.js (freeSeatsOfBooking, lockOwnBooking)

## D-037: Cleanup job uses `ORDER BY id FOR UPDATE SKIP LOCKED`
Alternatives: plain `UPDATE ... WHERE status='HELD' AND hold_expires_at < NOW()`
Why: a plain multi-row UPDATE locks rows in scan order and waits on rows users are working
on — it could deadlock with a hold, or stall user requests. Picking rows with
`ORDER BY id` (same lock order as everyone) and `SKIP LOCKED` (ignore rows someone else has
locked right now) means the job never waits on or blocks a user; skipped rows are handled
next round. The job also deletes idempotency keys stuck IN_PROGRESS > 5 min and any key
older than 24 h. Runs every 30 s via node-cron with a no-overlap flag; `ENABLE_JOBS=false`
turns it off on extra instances.
Trade-off: none — correctness never depended on it (lazy expiry).
Files: backend/src/jobs/expireHolds.js, backend/src/server.js

## D-038: Rate limits in memory for now (Redis store in stage 4)
Alternatives: Redis-backed counters now
Why: one server in stages 1–3, so in-memory counters are correct. Limits: 300 req / 15 min
per IP (whole API), 20 / 15 min per IP on login + register (password guessing), 10 holds /
min per **user** (the action that blocks seats). Answers 429 RATE_LIMITED. Disabled in tests.
Trade-off: with 3 servers each counts separately (effectively 3× the limit) until a shared
Redis store is added in stage 4. Behind Nginx, Express must `trust proxy` to see real IPs.
Files: backend/src/middleware/rateLimit.js

## D-039: Late payment vs cleanup job — to handle in stage 2
Note: the cleanup job may mark a booking EXPIRED before a late Razorpay payment arrives.
Stage 2's `confirmBooking()` must therefore also accept EXPIRED bookings that have a
captured payment: re-take the seats if still free (→ CONFIRMED) or refund (→ REFUNDED).
The state machine will gain `EXPIRED → CONFIRMED | REFUNDED` (only via a verified payment).
Files: backend/src/utils/stateMachine.js (stage 2)

## D-040: All Razorpay API calls go through one gateway module
Alternatives: call the razorpay library wherever needed
Why: one place to read (`razorpayGateway.js`), one module for tests to replace with a fake
(no network, no real keys), and only one file to change if we switched providers.
Errors from the library are turned into normal Errors with Razorpay's description.
Trade-off: a thin extra layer.
Files: backend/src/services/razorpayGateway.js

## D-041: Exactly one Razorpay order per booking (UNIQUE booking_id)
Alternatives: a new order every time the user clicks Pay
Why: the amount is fixed when seats are held, and Razorpay lets the user retry a failed
payment on the same order. One order per booking means "is this booking paid?" has one
answer, and two tabs can't create two payable orders. A repeat request returns the saved order.
Trade-off: none for our flow (amount never changes after the hold).
Files: backend/src/db/migrations/1765200000004_payments_stage2.js, services/paymentService.js

## D-042: REFUND_PENDING written before calling the refund API
Alternatives: call the refund API, then save the result
Why: if the server crashes or the API call fails between "we decided to refund" and "Razorpay
refunded", the decision would be lost — the customer paid and never gets money back. Writing
REFUND_PENDING in the same transaction as the decision, then calling the API after commit,
means the reconciliation job can always find and retry owed refunds. (This is the "outbox"
idea: record the intent durably, perform the side effect afterwards, retry until done.)
Trade-off: a refund may be retried; Razorpay rejects refunding more than was paid, and we
check the payment's refunded amount before retrying.
Files: backend/src/services/paymentService.js, backend/src/jobs/reconcilePayments.js

## D-043: Payment config safety — test keys only outside production; fake keys in tests
Alternatives: trust whatever is in .env
Why: a `rzp_live_` key in development could move real money — the server refuses to start.
Tests use fixed fake secrets and a fake gateway, so they never touch your account or keys.
Without keys the server still runs; payment endpoints answer 503 PAYMENTS_NOT_CONFIGURED.
Trade-off: none.
Files: backend/src/config/index.js

## D-044: /payments/verify needs no Idempotency-Key — confirmBooking() is idempotent by state
Alternatives: idempotency middleware on verify too (as first planned in CLAUDE.md §5.6)
Why: confirmation is naturally idempotent: the payment row records which payment was
processed (locked with FOR UPDATE), so a repeat finds "already processed" and returns the
same booking. The webhook path can't send our header anyway, and both paths must agree, so
the guarantee has to live in confirmBooking() itself. A header would add nothing.
`payment-order` keeps the middleware (it is also safe by UNIQUE(booking_id)).
Trade-off: deviation from the original plan, documented here.
Files: backend/src/routes/payments.js, backend/src/services/paymentService.js

## D-045: Never call Razorpay while holding database locks
Alternatives: create the order / fetch the payment inside the transaction
Why: a network call can take hundreds of ms or time out. Holding a row lock during it would
make every other request for those rows wait (seats, bookings) — a slow Razorpay would slow
our whole system. Pattern: call the API first (create order, fetch/capture payment), THEN open
a short transaction for the DB decision; refunds are recorded as REFUND_PENDING inside the
transaction and performed after COMMIT.
Trade-off: a Razorpay order can be created that we never save (e.g. two tabs racing); it's
simply never paid and expires on Razorpay's side.
Files: backend/src/services/paymentService.js

## D-046: Browser path re-fetches the payment from Razorpay; webhook path trusts its signed payload
Alternatives: trust the browser's fields; re-fetch in both paths
Why: the checkout signature only proves "Razorpay produced this order|payment pair" — not the
amount or that money was captured. So the browser path asks Razorpay (server → Razorpay) for
the payment. The webhook signature covers the WHOLE payload (amount, status, order), so its
payment entity can be used directly — no extra API call, faster 2xx reply.
confirmBooking() then checks amount + currency against our record and only proceeds for
`captured` (captures `authorized` payments if the account doesn't auto-capture).
Trade-off: one extra API call on the browser path.
Files: backend/src/services/paymentService.js

## D-047: Webhook route mounted before the JSON parser and the per-IP rate limit
Alternatives: treat it like any other route
Why: the signature is an HMAC over the exact bytes Razorpay sent. `express.json()` would parse
them, and re-serialising could change spacing or key order → signatures would never match.
So the route uses `express.raw()` and parses JSON only after verifying. Razorpay delivers
from a few IP addresses; a per-IP limit (300 / 15 min) could drop payment events during a
busy show, so the webhook route is outside it.
Trade-off: webhook-specific middleware order to remember (comment in app.js).
Files: backend/src/app.js, backend/src/routes/webhooks.js

## D-048: Webhook dedupe via webhook_events; unfinished events are processed again
Alternatives: dedupe only in confirmBooking()
Why: Razorpay delivers at least once (e.g. our reply was slow → it retries). The event id
(PRIMARY KEY) is inserted first; a repeat of a *finished* event returns `duplicate`. If an
earlier attempt crashed before `processed_at` was set, the event is processed again — safe,
because confirmBooking() is idempotent. Errors return 5xx so Razorpay retries.
The webhook secret is generated by us (random 24 bytes) into `.env`, and the user pastes the
same value into the Razorpay dashboard.
Trade-off: webhook_events grows; old rows can be pruned later.
Files: backend/src/services/webhookService.js

## D-049: Reconciliation job — poll Razorpay as a backup, every 2 minutes
Alternatives: trust webhooks only
Why: webhooks are usually instant but can be late or lost, and the browser path dies with the
tab. Every 2 min the job looks at orders still CREATED after 2 min (only the last 24 h), asks
Razorpay for that order's payments, and confirms any captured one through the same
`confirmBooking()`. It also retries every REFUND_PENDING refund. This is polling — wasteful as
the main mechanism, but right as a safety net for a few stuck rows.
Trade-off: Razorpay API calls every 2 min for stuck orders (bounded: 50 per run).
Files: backend/src/jobs/reconcilePayments.js, backend/src/server.js

## D-050: Cancelling a confirmed booking refunds in full, via the same outbox pattern
Alternatives: refund synchronously inside the transaction; manual refunds
Why: in one transaction the booking becomes CANCELLED, seats AVAILABLE, and the payment
REFUND_PENDING; after COMMIT the refund API is called. A failed call is retried by the
reconciliation job, so a cancelled booking can't silently keep the customer's money.
Trade-off: refund confirmation is asynchronous (booking says CANCELLED, payment shows the refund state).
Files: backend/src/services/bookingService.js, backend/src/services/refundService.js

## D-051: Dev-only checkout test page served by the backend at /dev
Alternatives: start the React frontend early; test payments only with scripts
Why: CLAUDE.md allows one tiny plain-HTML page in stages 0–2 to exercise the real Razorpay
popup. It's served by Express at `http://localhost:3000/dev/` only when NODE_ENV is not
production. Helmet's strict Content-Security-Policy (and Cross-Origin-Opener-Policy) are
removed for these files only, because they would block Razorpay's checkout script and iframe;
the API keeps the strict headers. The page uses only public data (the Key ID); the key secret
never reaches the browser.
Trade-off: a relaxed CSP on a dev page — never shipped to production.
Files: backend/dev/checkout.html, backend/dev/checkout.js, backend/src/app.js

## D-052: Stage 3 frontend = the approved prototype's design, React + plain CSS
Alternatives: a UI component library (MUI, Chakra, shadcn); Tailwind; TypeScript
Why: the user approved the red/black "marquee." prototype (v2), so the real app reuses its CSS and
components and swaps mock data for API calls. Plain CSS with variables and no component library
keeps the look non-generic and every style explainable. Fonts (Sora, Poppins) are self-hosted npm
packages, so there are no third-party font requests. Plain JavaScript, like the backend.
Trade-off: we write our own modal, toast, dropdown and loading states.
Files: frontend/src/styles.css, frontend/src/components/*

## D-053: JWT in sessionStorage; session restored via GET /me; 401 opens the login modal in place
Alternatives: localStorage (survives closing the tab); httpOnly cookie (JS can't read it)
Why: sessionStorage is simple and is cleared when the tab closes. On load, the token is trusted only
after `GET /api/auth/me` succeeds. Any request that gets a 401 while sending a token means the
session expired: the token is dropped and the login modal opens on the same page. After signing in,
an interrupted action (e.g. Buy) continues.
Trade-off: any script running on the page could read the token (XSS risk), the same as localStorage.
An httpOnly cookie + CSRF protection is the stronger option; noted as a later improvement.
Files: frontend/src/lib/api.js, frontend/src/store.jsx, frontend/src/components/Layout.jsx

## D-054: One fetch wrapper; automatic retry only when the outcome is unknown, with the same key
Alternatives: axios; retrying every failure; no retries
Why: `api.js` adds the token, turns every error into `ApiError { status, code, message, details }`,
and can retry. It retries only when it can't know what happened (network error, 5xx, 409
REQUEST_IN_PROGRESS), with backoff and jitter, re-sending the SAME Idempotency-Key, so the
server runs the action at most once. 4xx answers are definite and never retried.
Trade-off: retries make a slow failure take a few seconds longer.
Files: frontend/src/lib/api.js

## D-055: Idempotency keys tied to the user's intent
Alternatives: a new key per click; a key per page load
Why: hold = "hold THESE seats": the key is kept while the selection stays the same (double-click,
retry, "try again") and replaced when the selection changes or the server gives a definite answer.
Pay = "pay for this booking": one key per attempt to open payment; the server returns the same
Razorpay order anyway (D-041). Verify needs no key (idempotent by state, D-044). Buttons are also
disabled while waiting, but that's only UX; the key is the real guarantee.
Files: frontend/src/pages/Seats.jsx, frontend/src/pages/Checkout.jsx

## D-056: The server is the source of truth: pages read fresh, checkout is addressed by booking id
Alternatives: keep bookings in client state; pass the hold to checkout via router state
Why: `/checkout/:bookingId` loads the booking from the API, so a refresh, a new tab, or coming back
later (My tickets → Pay) all work the same way. The seat map refreshes every 20 s and on tab focus,
and a selected seat that turns out to be taken is dropped with a message (live updates come in
stage 4). After payment, if the browser-path verify fails or is slow, the booking page polls
`GET /api/bookings/:id` every 2 s for up to 60 s, because the webhook can confirm it.
Trade-off: more requests than a cached client store; fine at this scale.
Files: frontend/src/pages/*

## D-057: Small backend additions for the UI: paymentStatus + movieId on bookings, GET /api/cities
Alternatives: the frontend guesses refund state from booking status; hard-coded city list
Why: a CANCELLED booking can be "refund in progress" or "refunded", which only the payment row knows.
The booking object now includes `paymentStatus` (null before an order exists) and `show.movieId`
(for the poster and "Book again"). `GET /api/cities` lists cities with theatres for the city picker.
Read-only additions; tests extended (51 passing).
Files: backend/src/services/bookingService.js, backend/src/services/catalogService.js, backend/src/app.js

## D-058: Vite dev server watches files by polling
Alternatives: the default native watcher (macOS FSEvents)
Why: on the dev Mac, the native watcher hung the dev server at start-up (it never opened its port).
Polling every 300 ms always works. `VITE_NATIVE_WATCH=1` switches back.
Trade-off: a little CPU while the dev server runs. Dev only; production builds are unaffected.
Files: frontend/vite.config.js

## D-059: Redis is optional and fails fast
Alternatives: require Redis to start; let commands queue while Redis is down
Why: Redis is a helper (cache, rate-limit counters), never needed for correctness. Without
`REDIS_URL` the app behaves exactly as before. With it, the client has **no offline queue** (a
command while disconnected fails immediately) and every call has a 150 ms time limit, so a slow or
dead Redis makes requests fall back to Postgres instead of hanging. The client reconnects in the
background. Verified: with Redis stopped, `/api/movies` still answered in 2 ms and health said
"degraded".
Trade-off: during an outage, rate limits are not enforced (D-061) and responses are a bit slower.
Files: backend/src/db/redis.js

## D-060: Cache-aside on Redis with per-type TTLs; lazy expiry applied to cached seat maps
Alternatives: no cache; cache with long TTL only; write-through (update the cache on writes)
Why: catalog reads dominate traffic. Cached: movies, cities, a movie, a show (10 min), showtimes
(30 s, "seats left" is only a hint), seat maps (60 s TTL **plus** deleted on every seat change).
The seat-map cache stores raw status + `hold_expires_at`, and the lazy-expiry rule is applied on
every read (same rule as SQL, `effectiveStatusAt()`), so an expiring hold shows as free at the
exact second without any write. Single flight per server (one DB query per key when many miss
at once). Delete, don't update; a second delete ~1 s later closes the "reader cached old data just
before commit" gap. Holds, bookings, payments are never cached. The cache is off in tests by
default (each test resets the DB). Measured: seat map p95 0.8 ms vs 2.4 ms; +47% requests/s
at the same heavy fixed load (100 virtual users, no pauses; a relative result, not a maximum; loadtest/stage4-2026-12-11/RESULTS.md).
Trade-off: up to 30 s stale "seats left"; JS clock vs DB clock for the expiry second.
Files: backend/src/db/cache.js, backend/src/services/catalogService.js, backend/src/utils/availability.js

## D-061: Rate-limit counters in Redis, fail open
Alternatives: in-memory counters per server; fail closed (block when Redis is down)
Why: with 3 servers and round robin, per-server counters silently allow 3× every limit (e.g. 60
login attempts instead of 20). A shared Redis store makes every server count the same key,
atomically. If Redis fails, requests are let through (`passOnStoreError`): a broken limiter must not
take the site down, and correctness doesn't depend on rate limits. Limits are now configurable
(`RATE_LIMIT_*`), raised only for load-test runs.
Trade-off: no rate limiting during a Redis outage.
Files: backend/src/middleware/rateLimit.js

## D-062: trust proxy = exactly one hop (Nginx)
Alternatives: trust all proxies; read X-Forwarded-For by hand
Why: behind Nginx every request comes from Nginx's IP, so per-IP limits would lump all users
together. Nginx appends the real IP to `X-Forwarded-For`; `TRUST_PROXY=1` makes Express take the
address added by that one hop, which a client can't fake (a client-sent header is further left).
0 by default (no proxy in front locally).
Files: backend/src/app.js, docker/nginx.conf, docker-compose.yml

## D-063: Health check reports Redis but fails only on Postgres
Alternatives: fail on any dependency; check only that the process is alive
Why: `/api/health` returns `{status, database, redis}`. Postgres down → 503 (this server can't work;
Docker/Nginx should avoid it). Redis down → 200 "degraded" (still correct, slower). Failing on Redis
would take every server out of rotation because of a cache problem.
Files: backend/src/app.js, backend/Dockerfile (HEALTHCHECK)

## D-064: Seat changes announced by a Postgres trigger + LISTEN/NOTIFY; WebSocket-only Socket.IO
Alternatives: call "invalidate + broadcast" in each service after commit; Socket.IO Redis adapter
+ sticky sessions
Why: seats change in 6 code paths. One trigger on `show_seats` sends `pg_notify` for every visible
change; NOTIFY is delivered only after COMMIT (never for a rolled-back hold), so "DB first, cache
second" is guaranteed and nothing can be forgotten. Every server LISTENs, so every server hears
every change: it clears the cached map and emits to its own Socket.IO room `show:<id>`. That makes
the Redis adapter unnecessary. Clients use WebSocket only (no long-polling), so a connection is one
long-lived socket on one server and **no sticky sessions** are needed (ip_hash would also have sent
all load-test traffic from one IP to one server). On listener reconnect, all cached seat maps are
cleared (missed notifications). Frontend: patches changed seats, reloads the full map after a
reconnect, LIVE badge, 60 s backup refresh.
Trade-off: no live updates on networks that block WebSockets (map still refreshes); every server
holds one extra Postgres connection.
Files: backend/src/db/migrations/1765200000005_seat_change_notify.js, backend/src/realtime/*,
frontend/src/lib/live.js, frontend/src/pages/Seats.jsx

## D-065: Nginx as reverse proxy + L7 load balancer, same origin
Alternatives: HAProxy; a cloud load balancer; exposing the APIs directly
Why: round robin over api1–3 with keepalive; passive health checks (max_fails=3, fail_timeout=10s);
`proxy_next_upstream` retries a dead server only for idempotent requests (never a POST that may have
run; the client retries those with its Idempotency-Key); WebSocket upgrade headers and a 1 h read
timeout for /socket.io; serves the React build (hashed assets cached for a year, index.html
no-cache, SPA fallback). One origin (localhost:8080) → no CORS. ngrok points here for webhooks.
Trade-off: a single Nginx is a single point of failure (fine for this project).
Files: docker/nginx.conf, docker/nginx.Dockerfile

## D-066: Docker Compose: one-shot setup, 3 API copies, only Nginx exposed
Alternatives: run migrations on API start-up; expose Postgres/Redis ports; Alpine base image
Why: `setup` runs migrations and seeds **only if empty**, before any API starts (3 copies never
migrate at once; restarting never wipes data). api1 runs the jobs (`ENABLE_JOBS=true`), api2/3 don't.
Health checks gate the start order. Only Nginx has a host port (8080). Postgres data in a named volume;
Redis is a pure cache (128 MB, allkeys-lru, no persistence). Secrets come from backend/.env at runtime,
never baked into images (.dockerignore). Backend image: node:22-bookworm-slim, `npm ci --omit=dev`,
non-root user, HEALTHCHECK via Node's fetch. Frontend: multi-stage build → nginx:alpine + static files.
Trade-off: Debian slim image is a bit bigger than Alpine (bcrypt needs glibc prebuilds).
Files: docker-compose.yml, backend/Dockerfile, backend/.dockerignore, .dockerignore, backend/src/db/setup.js

## D-067: Load tests with k6 + SQL proof, on a separate database
Alternatives: only jest concurrency tests; Apache Bench / autocannon
Why: k6 scripts in JavaScript with scenarios and thresholds: race (single seat, same set, overlapping
pairs in random order), browse (cache on/off, with or without pauses), mixed (90% browse / 10% book).
Correctness is proven by SQL afterwards (double-booked seats, partial bookings, orphan seats = 0),
not only by HTTP codes. Local runs use a separate `ticketing_load` database and Redis database 2 so
test users never touch dev data. Rate limits are raised only for these runs and the README says so.
Numbers are relative (everything on one laptop).
Files: loadtest/*


## D-068: No Nginx rate limit for now (app-layer limits only)
Alternatives: Nginx `limit_req` per IP in front of the app
Why: the app already limits per IP (Redis, shared by all servers) and per user for holds; at our
scale there are no floods to absorb; a per-IP limit at Nginx can block many users behind one shared
IP (college Wi-Fi, office NAT). Note: our own `apiLimiter` and `authLimiter` are per IP too, kept loose for that reason.
Trade-off: a flood reaches Node before being rejected. Add a loose `limit_req` (or a CDN/WAF) if the app
is ever deployed publicly.
Files: backend/src/middleware/rateLimit.js, docker/nginx.conf

## D-069: Demo shows kept topped up by an hourly insert-only job
Alternatives: seed far into the future (data still runs out, huge tables); re-run the seed (wipes bookings);
a cron outside the app
Why: the seed created 3 days of shows, so the app (and the hosted demo) would show "no shows" soon after.
The job inserts only missing slots for the next 7 days: `UNIQUE(screen_id, starts_at)` + `ON CONFLICT DO
NOTHING` = idempotent and race-safe; past slots skipped; movie per slot computed from date/slot/screen so every
run agrees. Runs at start-up (fills gaps after downtime) and hourly, on the jobs server only. The seed calls the
same function (one source of truth for times, prices, rotation; seed now covers 7 days).
Trade-off: generated data in the shows table; a real deployment with real schedules sets
`AUTO_SCHEDULE_SHOWS=false`. Old shows are kept (bookings reference them); cleanup not needed at this size.
Files: backend/src/jobs/scheduleShows.js, src/db/seed.js, src/server.js, src/config/index.js, tests/scheduleShows.test.js

## D-070: Stage 5 re-tests everything in one session; capacity measured with a fixed request rate
Alternatives: keep the Stage 4 numbers and only add new tests; measure capacity with "users without pauses"
(closed model, as in Stage 4); test each scenario twice (no pauses and real 5 s pauses)
Why: Stage 4 runs were fixed loads, described wrongly as stress/capacity (corrected 2026-12-13). One session on
one setup makes every number comparable. Capacity = k6 sends a **set number of requests per second** (open model),
raised step by step until a target fails (p95 < 200 ms reads, < 500 ms holds, errors < 1%); each step is its own
run with a warm-up that is not counted. The safe limit is re-run to confirm it. Cache on/off comparisons use one
fixed request rate for both runs (identical load). Real users are an **estimate** via Little's Law from the measured
safe limit, with the formula checked by a 1,000-VU run with real 5 s pauses. Resource use (CPU, memory, event loop,
DB pool, k6 itself) is recorded so the bottleneck is known. No stress or spike tests this time (user's choice).
Trade-off: ~3 hours of runs on a laptop that also runs k6, so absolute numbers stay laptop numbers.
Added 2026-12-14 before the runs (user's OK; from a first attempt that was rolled back completely), REPORT §6a item 6:
(1) dropped iterations ≥ 1% = fail (k6 runs out of VUs because answers got slow, so it is not "k6's limit");
(2) no gaps: refine until the safe limit and breaking point are ≤ 500 req/s (browse) / 250 actions/s (mixed) apart,
a failed confirm reopens the search below it (checked by loadtest/tools/ladder_selftest.py);
(3) fresh database before every test; Docker uses its own `marquee_load` via `APP_DB`, the normal data is untouched;
(4) runs only on the charger with Low Power Mode off, power recorded every 2 s, a run during which it changed is redone.
Files: loadtest/stage5-2026-12-14/REPORT.md (plan + results), loadtest/ (scripts), docker-compose.yml (APP_DB)

## D-071: Runtime metrics switch for load testing (off by default)
Alternatives: only outside tools (top / docker stats); a /metrics endpoint (Prometheus style)
Why: to name the bottleneck in Stage 5 we need numbers only the process knows: event-loop delay, DB pool
"waiting" (requests queued for a connection), cache hits/misses, plus its own CPU and memory. With
METRICS_LOG_MS > 0 each server writes one JSON line per interval to stdout (independent of LOG_LEVEL). Off by
default, so normal runs are unchanged. Event-loop delay is reported as the EXTRA delay beyond Node's 10 ms sampling
tick (the raw histogram reads ≈ 10 ms when idle; found in the smoke runs). A /metrics endpoint would be the
production choice (scraped by Prometheus), but it's more moving parts than a laptop test needs.
Trade-off: one timer per second per server while on; stdout gets one extra line per second.
Files: backend/src/utils/runtimeMetrics.js, src/server.js, src/config/index.js, docker-compose.yml,
tests/runtimeMetrics.test.js, loadtest/tools/stage5.py (reads the lines)


## D-072: Project name Movigo (was "ticket-booking-system" / "marquee.")
Alternatives: keep the working names
Why: the user chose the final name before publishing on GitHub (2026-12-14). Everything that said "marquee" (logo,
page titles, Razorpay checkout name, browser storage keys, package names, Docker project / image / database / user)
now says movigo; the repo and README are "Movigo".
Trade-off: the Docker project name changes its volume (`marquee_pgdata` → `movigo_pgdata`), so Docker starts with a
fresh demo database (the setup container migrates + seeds it); the old volume stays until deleted. Browser storage
keys changed, so anyone logged in must log in again. Dated records (Stage 4/5 reports, raw data, older decisions and
changelog entries) keep the names that were true at the time.
Files: docker-compose.yml, frontend/ (index.html, Layout.jsx, Checkout.jsx, api.js, store.jsx, styles.css,
package.json), prototype/, backend/package.json, loadtest/tools/stage5.py, loadtest/check-double-bookings.sql, docs
