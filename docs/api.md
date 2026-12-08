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

## Auth
| Method | Path | Body | Returns |
|---|---|---|---|
| POST | `/api/auth/register` | `{ name, email, password }` | `{ user, token }` |
| POST | `/api/auth/login` | `{ email, password }` | `{ user, token }` |
| GET 🔒 | `/api/auth/me` | — | `{ user }` |

## Catalog (public)
| Method | Path | Returns |
|---|---|---|
| GET | `/api/movies` | list of movies |
| GET | `/api/movies/:id/shows?date=&city=` | shows of the movie |
| GET | `/api/shows/:id` | show + movie + theatre/screen |
| GET | `/api/shows/:id/seats` | seat map; expired holds shown as AVAILABLE (lazy expiry) |

## Holds and bookings
| Method | Path | Notes |
|---|---|---|
| POST 🔒🔁 | `/api/shows/:id/holds` | body `{ seatIds: [..] }` → holds all or none; creates booking `PAYMENT_PENDING`; returns `{ bookingId, amountPaise, expiresAt }`; **409** if any seat taken |
| DELETE 🔒 | `/api/bookings/:id/hold` | release my hold |
| GET 🔒 | `/api/bookings` | my bookings |
| GET 🔒 | `/api/bookings/:id` | one booking (404 if not mine) |
| POST 🔒 | `/api/bookings/:id/cancel` | cancel confirmed booking (404 if not mine) |

## Payments (stage 2)
| Method | Path | Notes |
|---|---|---|
| POST 🔒🔁 | `/api/bookings/:id/payment-order` | creates (or reuses) Razorpay order; amount computed server-side |
| POST 🔒🔁 | `/api/payments/verify` | browser path: `{ razorpay_order_id, razorpay_payment_id, razorpay_signature }` → verify → confirm |
| POST | `/api/webhooks/razorpay` | called by Razorpay; raw body + `X-Razorpay-Signature`; no JWT |

## Proposed defaults (to confirm)
Hold 5 min · max 10 seats per booking · one active hold per user per show ·
409 for seats taken.
