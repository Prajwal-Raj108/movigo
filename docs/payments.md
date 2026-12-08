# Payments (Razorpay test mode)

> Implemented in **Stage 2**. This file is the design; it will be updated with real code
> references. Concept background: [concepts.md §14–16](concepts.md#14-payments-razorpay-test-mode).

## Test mode in one paragraph
Official Razorpay, same APIs, popup, signatures and webhooks as live; only the keys
differ (`rzp_test_...`). No real money, no KYC. Test outcomes: test cards, or UPI IDs
`success@razorpay` / `failure@razorpay`. Switching to live keys (after KYC) would make
the same code real.

## Keys
| Key | Where | Why |
|---|---|---|
| Key ID (`rzp_test_...`) | `.env`, may appear in frontend checkout | identifies the account only |
| Key secret | `.env`, **server only** | signs/verifies browser-path payments, calls Razorpay APIs |
| Webhook secret | `.env`, **server only** | verifies webhook signatures |

You paste keys into `.env` yourself; never in chat, never committed.

## Flow
1. **Hold** → booking `PAYMENT_PENDING`, seats HELD.
2. **Create order** `POST /api/bookings/:id/payment-order`
   - amount = sum of held seats' `price_paise` (server-side; never from browser)
   - Razorpay order created with `receipt = booking id`
   - **`razorpay_order_id` saved in `payments` before the user pays**
   - idempotent: a repeat returns the same order
3. **Checkout** popup in the browser; user pays.
4. **Confirm** — two paths, both call `confirmBooking()`:

### Browser path (fast UX)
Checkout success handler gives `razorpay_order_id`, `razorpay_payment_id`,
`razorpay_signature` → `POST /api/payments/verify` → server recomputes
`HMAC_SHA256(order_id + "|" + payment_id, key_secret)` and compares (constant-time)
→ match → `confirmBooking()`.

### Webhook path (reliable)
Razorpay → `POST /api/webhooks/razorpay` (one URL for the whole app, registered in the
dashboard; via ngrok in development). Server verifies `X-Razorpay-Signature` =
`HMAC_SHA256(raw_body, webhook_secret)` → **raw body needed** (parsing JSON first would
change the bytes). Inserts the event id into `webhook_events`; already there → skip
(at-least-once delivery). Responds 2xx quickly.

### `confirmBooking(orderId, paymentId)` — one transaction, idempotent
1. Find booking by order id; `SELECT ... FOR UPDATE` on the booking row.
2. Already CONFIRMED → return it (second path does nothing).
3. For each seat (sorted):
   - still held by this booking → BOOKED
   - hold expired but seat still free → take it with the same atomic update
   - taken by someone else → mark for refund
4. Any seat lost → Razorpay refund API, booking `REFUNDED`. Otherwise `CONFIRMED`.

## Edge cases
| Case | Handling |
|---|---|
| Tab closed after paying | webhook confirms |
| Webhook delayed / lost | reconciliation job asks Razorpay about stuck PAYMENT_PENDING bookings |
| Webhook delivered twice | `webhook_events` PK → skipped |
| Both paths arrive | first confirms; second sees CONFIRMED |
| Fake success request | signature mismatch → rejected |
| Amount tampering | amount never read from the client |
| Payment failed | keep hold; user may retry on the same order until cancel/expiry (D-019, to confirm) |
| Paid after seat taken | automatic refund |

## Development setup (stage 2)
- Razorpay test account (you sign up).
- ngrok: gives a temporary public URL that forwards to `localhost:3000`, because
  Razorpay's servers cannot reach your laptop.
