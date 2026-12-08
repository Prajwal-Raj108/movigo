# Database Design

> **Draft.** The final schema is presented in the Stage 1 plan and written as migrations.
> This file will then document the real columns. Every constraint and index has a "why".

## Ground rules
- **Seat status belongs to a show, not a seat** → `seats` (physical) vs `show_seats` (per show). (D-013)
- **Money in integer paise** (`*_paise` columns, `integer`). (D-011)
- **Times in UTC** (`timestamptz`). (D-012)
- **UUID primary keys** for user-facing objects (`gen_random_uuid()`, built into Postgres 13+). (D-009)
- **Constraints in the database** (NOT NULL, UNIQUE, FK, CHECK) so bad data is refused even if code has a bug. (D-001)

## Relationships

```
users ──< bookings >── shows >── movies
              │          │
              │          └── screens >── theatres
              │                 │
              │               seats
              │                 │
              └──< booking_seats >── show_seats (show × seat)
              │
              └──< payments
idempotency_keys (per user + key)      webhook_events (per Razorpay event)
```
(`A ──< B` = one A has many B.)

## Tables (draft)

### users
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| name | text NOT NULL | |
| email | text NOT NULL **UNIQUE** | UNIQUE → no two accounts per email (also creates an index used by login) |
| password_hash | text NOT NULL | bcrypt hash, never the password |
| created_at | timestamptz | |

### movies
id, title, duration_min, language, genre, rating, poster_url.

### theatres
id, name, city, address. *(Index on `city` if we filter shows by city — decided in Stage 1.)*

### screens
id, theatre_id **FK → theatres**, name.

### seats (physical seats, permanent)
| Column | Notes |
|---|---|
| id, screen_id FK | |
| row_label, seat_number | e.g. "A", 5 |
| category | e.g. REGULAR / PREMIUM |
| **UNIQUE(screen_id, row_label, seat_number)** | a screen can't have two "A5" seats |

### shows
id, movie_id FK, screen_id FK, starts_at timestamptz.

### show_seats (status of each seat for each show — where holds happen)
| Column | Notes |
|---|---|
| id | PK |
| show_id FK, seat_id FK | |
| status | **CHECK IN ('AVAILABLE','HELD','BOOKED')** — DB refuses any other value |
| price_paise | price for this show (can differ by show / category) |
| held_by_user_id | who holds it (NULL if AVAILABLE) |
| booking_id | which booking holds/owns it |
| hold_expires_at | deadline of the hold (lazy expiry compares with `NOW()`) |
| updated_at | |
| **UNIQUE(show_id, seat_id)** | one status row per seat per show |
| **INDEX(show_id, status)** | seat map loads and availability checks filter by show (and often status) |

### bookings
| Column | Notes |
|---|---|
| id | **uuid** PK (not guessable) |
| user_id FK, show_id FK | |
| status | CHECK IN ('PAYMENT_PENDING','CONFIRMED','EXPIRED','FAILED','REFUNDED','CANCELLED') |
| amount_paise | computed server-side from held seats |
| expires_at | hold deadline for the booking |
| created_at, updated_at | |
| **INDEX(user_id)** | "my bookings" query |
| **INDEX(status, expires_at)** | cleanup job: `WHERE status='PAYMENT_PENDING' AND expires_at < NOW()` |

### booking_seats
booking_id FK, show_seat_id FK, **PK(booking_id, show_seat_id)** — which seats belong to which booking.

### payments
| Column | Notes |
|---|---|
| id, booking_id FK | |
| razorpay_order_id **UNIQUE** | saved BEFORE the user pays — the thread linking Razorpay to our booking |
| razorpay_payment_id **UNIQUE** | one payment can't confirm two bookings |
| amount_paise, status, refund_id | |
| created_at, updated_at | |

### idempotency_keys
key, user_id, endpoint, request_hash, status, response_code, response_body jsonb, created_at.
**UNIQUE(key)** (likely scoped per user) — the insert that fails is how a repeat is detected.

### webhook_events
event_id **PK**, type, payload jsonb, received_at, processed_at.
PK on event_id → a re-delivered event is detected and skipped (webhooks are at-least-once).

## Indexes — why they matter (interview topic)
An index is like a book's index: the database jumps to matching rows instead of reading
the whole table (a "sequential scan"). Costs: extra disk, and every INSERT/UPDATE must
also update the index. So we add indexes only for queries we actually run.
UNIQUE constraints and primary keys automatically create an index.
(Full explanation of indexing will be added to concepts.md when we cover it.)
