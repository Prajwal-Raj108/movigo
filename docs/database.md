# Database Design

Schema source of truth: `backend/src/db/migrations/` (raw SQL). This file explains **why**
every column, constraint and index exists. Indexing and constraints are common interview
topics — read the "why" column.

## Ground rules
- **Seat status belongs to a show, not a seat** → `seats` (physical) vs `show_seats` (per show). (D-013)
- **Money in integer paise** (`*_paise`, `integer`). (D-011)
- **Times in UTC** (`timestamptz`). (D-012)
- **UUIDs for user-facing private objects** (users, bookings, payments); integer ids for
  public catalog data and `show_seats` (D-024).
- **Constraints in the database** (NOT NULL, UNIQUE, FK, CHECK) so bad data is refused even if code has a bug. (D-001)

## Migrations
| File | Creates |
|---|---|
| `1765200000001_catalog.js` | `set_updated_at()` trigger function, users, movies, theatres, screens, seats, shows |
| `1765200000002_bookings.js` | bookings, show_seats, booking_seats |
| `1765200000003_payments_idempotency.js` | payments, idempotency_keys, webhook_events |
| `1765200000004_payments_stage2.js` | payments: UNIQUE(booking_id), REFUND_PENDING status, refunded_at, (status, updated_at) index |

Commands (from `backend/`): `npm run migrate` · `npm run migrate:down` (undo last) · `npm run migrate:test`.
Which migrations already ran is stored in the `pgmigrations` table.

## Relationships

```
users ──< bookings >── shows >── movies
              │          │
              │          └── screens >── theatres
              │                 │
              │               seats
              │                 │
              ├──< booking_seats >── show_seats (one per show × seat)
              │
              └──< payments
users ──< idempotency_keys          webhook_events (standalone)
```
(`A ──< B` = one A has many B.)

---

## Tables

### users
| Column | Type | Why |
|---|---|---|
| id | uuid PK, `gen_random_uuid()` | not guessable |
| name | text NOT NULL, CHECK length 1–100 | |
| email | text NOT NULL **UNIQUE**, CHECK `email = lower(email)` | one account per email; stored lowercase so `A@x.com` and `a@x.com` can't both exist. UNIQUE also creates the index login uses |
| password_hash | text NOT NULL | bcrypt hash, never the password |
| created_at | timestamptz | |

### movies
id (int identity PK), title, duration_min (CHECK > 0), language, genre, rating (certificate U/UA/A), poster_url.

### theatres
id, name, city, address. **INDEX(city)** — shows are filtered by city.

### screens
id, theatre_id **FK**, name. **UNIQUE(theatre_id, name)** — no two "Screen 1" in one theatre.

### seats (physical, permanent, no status)
id, screen_id FK, row_label ("A"), seat_number (CHECK > 0), category (CHECK REGULAR/PREMIUM).
**UNIQUE(screen_id, row_label, seat_number)** — a screen can't have two "A5" seats.

### shows
id, movie_id FK, screen_id FK, starts_at timestamptz.
- **UNIQUE(screen_id, starts_at)** — a screen can't run two shows at the same moment. Also what makes the
  `scheduleShows` job safe to repeat: `INSERT ... ON CONFLICT (screen_id, starts_at) DO NOTHING` (D-069).
- **INDEX(movie_id, starts_at)** — "shows of this movie, upcoming, by time".

### show_seats ⭐ (where holds happen)
| Column | Why |
|---|---|
| id bigint PK | **holds lock rows in ascending `id` order** (D-006) |
| show_id FK, seat_id FK | |
| status | CHECK IN (AVAILABLE, HELD, BOOKED) |
| price_paise | per show (premium seats cost more) |
| held_by_user_id FK | who holds it |
| booking_id FK | the **one** booking holding/owning this seat — a single column, so a seat can never belong to two active bookings (safety net) |
| hold_expires_at | deadline for lazy expiry |
| updated_at | set by trigger |

Constraints and indexes:
- **UNIQUE(show_id, seat_id)** — exactly one status row per seat per show.
- **CHECK `show_seats_status_consistent`** — columns must match the status:
  AVAILABLE → holder, booking, expiry all NULL; HELD → all set; BOOKED → booking set, no expiry.
  A buggy query that sets `status='HELD'` but forgets `hold_expires_at` is refused by the DB (D-025).
- **INDEX(show_id, status)** — seat map and availability queries filter by show.
- **Partial INDEX(booking_id) WHERE booking_id IS NOT NULL** — release / cancel / confirm find a booking's seats.
- **Partial INDEX(hold_expires_at) WHERE status='HELD'** — cleanup job finds expired holds without scanning every seat.

### bookings
| Column | Why |
|---|---|
| id uuid PK | not guessable / countable (D-009) |
| user_id FK, show_id FK | |
| status | CHECK IN (PAYMENT_PENDING, CONFIRMED, EXPIRED, FAILED, REFUNDED, CANCELLED) |
| amount_paise | CHECK ≥ 0, computed server-side from seat prices |
| expires_at | hold deadline (same value as the seats' `hold_expires_at`) |
| created_at, updated_at | updated_at by trigger |

- **INDEX(user_id, created_at DESC)** — "my bookings, newest first" reads straight from the index in order.
- **INDEX(status, expires_at)** — cleanup job: `status='PAYMENT_PENDING' AND expires_at < NOW()`.
- **Partial UNIQUE INDEX(user_id, show_id) WHERE status='PAYMENT_PENDING'** — at most one
  pending hold per user per show (D-026). Two concurrent holds by the same user → the second
  INSERT violates it → 409.

### booking_seats
booking_id FK, show_seat_id FK, price_paise (price at booking time — history survives later
price changes). **PK(booking_id, show_seat_id)**.

### payments
| Column | Why |
|---|---|
| id uuid PK | |
| booking_id FK **UNIQUE** | exactly **one Razorpay order per booking** (migration 4, D-041); two tabs can't create two payable orders |
| razorpay_order_id **UNIQUE** | saved before the user pays; links Razorpay events to our booking |
| razorpay_payment_id **UNIQUE** | one payment can't confirm two bookings |
| amount_paise | what the order is for (from the booking, never the browser) |
| status | CREATED (order made, not paid) → CAPTURED (money received) → REFUND_PENDING (we owe it back; written **before** calling the refund API) → REFUNDED. FAILED reserved |
| refund_id, refunded_at | Razorpay refund id and time |

- **INDEX(status, updated_at)** — reconciliation job: "orders still CREATED", "refunds still pending". |

### idempotency_keys
id, user_id FK, key, endpoint, request_hash, status (IN_PROGRESS/COMPLETED), response_code,
response_body jsonb, created_at.
- **UNIQUE(user_id, key)** — the failed INSERT *is* how a repeat is detected; scoped per user
  so one user can't collide with (or read) another user's key.
- **INDEX(created_at)** — cleanup of old keys.

### webhook_events (stage 2)
event_id **PK**, type, payload jsonb, received_at, processed_at. PK → re-delivered event detected and skipped.

---

## Triggers
`set_updated_at()` runs `BEFORE UPDATE` on bookings, show_seats, payments and sets
`updated_at = NOW()`. Then no query can forget to update it (D-027).

## Indexes — the idea (interview topic)
An index is like a book's index: the database jumps to matching rows instead of reading
the whole table (a *sequential scan*). Most are **B-trees** (sorted trees → fast equality,
range and ORDER BY). Costs: extra disk, and every INSERT/UPDATE must also update each index.
So we add indexes only for queries we actually run.

- **Primary keys and UNIQUE constraints create an index automatically.**
- **Composite index (a, b):** useful for queries filtering on `a`, or `a` and `b` (leftmost prefix rule). `(show_id, status)` helps `WHERE show_id = ?` too.
- **Partial index (`WHERE ...`):** indexes only some rows → smaller and faster; a partial UNIQUE index enforces uniqueness only among those rows (our "one pending hold").
