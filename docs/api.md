# API

> **Draft.** Final endpoints are confirmed in the Stage 1 plan. This file is the
> contract between frontend and backend: what to send, what comes back, which errors.

## Conventions
- Base path `/api`. JSON in, JSON out.
- **Auth:** `Authorization: Bearer <JWT>` on protected endpoints (🔒). The user id always
  comes from the token, never from the body.
- **Idempotency:** endpoints marked 🔁 require header `Idempotency-Key: <uuid>`
  (one key per user action; resend the same key on retry).
- **Error format** (every error):
  ```json
  { "error": { "code": "SEATS_TAKEN", "message": "Some seats were taken, please reselect" } }
  ```
- **Status codes:** 200 OK · 201 created · 400 validation · 401 not logged in ·
  404 not found **or not yours** · 409 conflict (seats taken, invalid state) ·
  422 business rule (e.g. too many seats) · 429 rate limited · 500 server error.
- Money in **paise**, times in **UTC ISO-8601**.

## Auth ✅ implemented
| Method | Path | Body | Success | Errors |
|---|---|---|---|---|
| POST | `/api/auth/register` | `{ name (1–100), email, password (8–72) }` | **201** `{ user, token }` | 400 VALIDATION_ERROR · 409 EMAIL_TAKEN |
| POST | `/api/auth/login` | `{ email, password }` | **200** `{ user, token }` | 400 · 401 UNAUTHORIZED (same for unknown email and wrong password) |
| GET 🔒 | `/api/auth/me` | — | **200** `{ user }` | 401 |

`user` = `{ id, name, email, createdAt }`. Email is trimmed and lowercased. `token` is a JWT
valid for 1 h; send it as `Authorization: Bearer <token>`.

## Catalog (public, no login) ✅ implemented
| Method | Path | Success | Errors |
|---|---|---|---|
| GET | `/api/cities` | `{ cities: ["Mumbai", "Pune"] }`: cities that have a theatre (for the city picker) | — |
| GET | `/api/movies` | `{ movies: [{ id, title, durationMin, language, genre, rating, posterUrl }] }` | — |
| GET | `/api/movies/:id` | `{ movie }` | 400 bad id · 404 |
| GET | `/api/movies/:id/shows?date=YYYY-MM-DD&city=Pune` | `{ shows: [{ id, startsAt, theatre: { id, name, city }, screen: { id, name }, availableSeats }] }` — upcoming only | 400 · 404 movie |
| GET | `/api/shows/:id` | `{ show: { id, startsAt, movie, theatre, screen } }` | 400 · 404 |
| GET | `/api/shows/:id/seats` | `{ showId, seats: [{ id, row, number, category, pricePaise, status }] }` | 400 · 404 |

- `date` is an **IST calendar day**; `city` is case-insensitive. Both optional.
- Seat `id` is the **show_seat id** — send these ids when holding.
- Seat `status` has the **lazy-expiry rule** applied: an expired hold shows as `AVAILABLE`.
  The map is a snapshot; the hold request is the final check. Who holds a seat is never returned.

## Holds and bookings
| Method | Path | Notes |
|---|---|---|
| POST 🔒🔁 | `/api/shows/:id/holds` | ✅ body `{ seatIds: [showSeatId, ...] }` → holds all or none, creates booking `PAYMENT_PENDING`. **201** `{ booking }`. Errors: 400 VALIDATION_ERROR / DUPLICATE_SEATS / INVALID_SEATS / IDEMPOTENCY_KEY_REQUIRED · 404 show · **409 SEATS_TAKEN** (`details.seatId`) / ACTIVE_HOLD_EXISTS / REQUEST_IN_PROGRESS · 422 TOO_MANY_SEATS / SHOW_STARTED / IDEMPOTENCY_KEY_REUSED |
| DELETE 🔒 | `/api/bookings/:id/hold` | ✅ release my pending hold → seats AVAILABLE, booking CANCELLED (EXPIRED if the hold had run out). **200** `{ booking }` · 404 · 409 INVALID_STATE |
| GET 🔒 | `/api/bookings` | ✅ my bookings, newest first: `{ bookings: [booking] }` |
| GET 🔒 | `/api/bookings/:id` | ✅ `{ booking }`; **404** if it doesn't exist, isn't mine, or the id is malformed |
| POST 🔒 | `/api/bookings/:id/cancel` | ✅ cancel a CONFIRMED booking → seats AVAILABLE + **full refund** via Razorpay (payment REFUND_PENDING → REFUNDED). **200** `{ booking }` · 404 · 409 INVALID_STATE · 422 CANCELLATION_CLOSED (less than 60 min before the show) |

## Payments (stage 2)
| Method | Path | Notes |
|---|---|---|
| POST 🔒🔁 | `/api/bookings/:id/payment-order` | ✅ creates (or reuses — one order per booking) the Razorpay order. Amount from the booking, never the client. **201** `{ order: { bookingId, orderId, amountPaise, currency, keyId, expiresAt } }` · 404 · 409 INVALID_STATE / HOLD_EXPIRED · 503 PAYMENTS_NOT_CONFIGURED |
| POST 🔒 | `/api/payments/verify` | ✅ browser path. Body: the 3 fields the checkout success handler returns `{ razorpay_order_id, razorpay_payment_id, razorpay_signature }`. Verifies HMAC → checks the order is mine → fetches the payment from Razorpay → `confirmBooking()`. **200** `{ outcome, booking }` where outcome is CONFIRMED, ALREADY_PROCESSED or REFUND_* (booking REFUNDED). 400 INVALID_SIGNATURE · 404 not my order. No Idempotency-Key: idempotent by state (D-044) |
| POST | `/api/webhooks/razorpay` | ✅ called by **Razorpay**, not browsers. No JWT — authenticated by `X-Razorpay-Signature` (HMAC of the raw body with the webhook secret). Dedupe by `X-Razorpay-Event-Id`. Handles `payment.captured`, `order.paid` (→ `confirmBooking()`), `payment.failed` (noted; hold kept). **200** `{ status: processed|duplicate, eventId, outcome }` · 400 INVALID_SIGNATURE · 503 WEBHOOKS_NOT_CONFIGURED · 5xx → Razorpay retries |

## Booking rules (confirmed, configurable in `.env`)
Hold 5 min · max 10 seats per booking · one pending hold per user per show ·
cancel until 60 min before the show · rate limits: 10 holds/min per user, 20 login attempts / 15 min per IP, 300 requests / 15 min per IP (429 RATE_LIMITED).

## Booking object
```json
{
  "id": "22b8817a-…",            // UUID
  "status": "PAYMENT_PENDING",   // see state-machines.md
  "amountPaise": 70000,          // computed on the server from seat prices
  "expiresAt": "2026-12-08T12:51:48Z",  // hold deadline; null unless PAYMENT_PENDING
  "createdAt": "…",
  "show": { "id": 19, "startsAt": "…", "movieId": 3, "movieTitle": "…", "theatre": "…", "city": "Pune", "screen": "Screen 1" },
  "seats": [{ "id": 2279, "row": "J", "number": 11, "category": "PREMIUM", "pricePaise": 35000 }],
  "paymentStatus": "REFUND_PENDING" // null before a Razorpay order exists; else CREATED, CAPTURED,
                                    // FAILED, REFUND_PENDING or REFUNDED (lets the UI say "refund in progress")
}
```

## Idempotency behaviour
| Situation | Response |
|---|---|
| New key | request runs; response saved with the key |
| Same key + same body, finished | saved status + body replayed, header `Idempotent-Replayed: true` |
| Same key, still running | 409 REQUEST_IN_PROGRESS — retry shortly |
| Same key + different body | 422 IDEMPOTENCY_KEY_REUSED |
| Request failed with 5xx | key forgotten, so a retry runs again |

Keys are per user (two users can't collide).
