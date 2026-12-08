# Payments (Razorpay test mode)

Implemented in **Stage 2**. Concept background: [concepts.md §14–16, §32–35](concepts.md).

## Test mode in one paragraph
Official Razorpay with the same APIs, popup, signatures and webhooks as live; only the keys
differ (`rzp_test_...`). No real money, no KYC. Test outcomes: card `4100 2800 0000 1007`
(any future expiry, any CVV) or UPI `success@razorpay` / `failure@razorpay`. Switching to
live keys (after KYC) would make the same code real. Outside production the server refuses
to start with `rzp_live_` keys (D-043).

## Keys (all in `backend/.env`, never committed)
| Key | Who creates it | Where it's used | Secret? |
|---|---|---|---|
| `RAZORPAY_KEY_ID` (`rzp_test_...`) | Razorpay dashboard → API Keys | server + checkout popup in the browser | no — identifies the account |
| `RAZORPAY_KEY_SECRET` | Razorpay dashboard (shown once) | server only: API calls, browser-path signature | **yes** |
| `RAZORPAY_WEBHOOK_SECRET` | **us** (random, generated into `.env`), pasted into the dashboard webhook | server only: webhook signature | **yes** |

## Code map
| File | Job |
|---|---|
| `services/razorpayGateway.js` | the only file calling Razorpay's API (create order, fetch/capture payment, order payments, refund) |
| `services/paymentService.js` | `createPaymentOrder`, **`confirmBooking`**, `verifyBrowserPayment` |
| `services/webhookService.js` | signature, dedupe, dispatch webhook events |
| `services/refundService.js` | `processRefund` — performs a REFUND_PENDING refund |
| `jobs/reconcilePayments.js` | every 2 min: confirm missed payments, retry refunds |
| `utils/signatures.js` | HMAC-SHA256 checks (constant-time) |
| `dev/checkout.html`, `dev/checkout.js` | dev-only test page at `http://localhost:3000/dev/` |

## Flow
```
1. POST /api/shows/:id/holds              → booking PAYMENT_PENDING, seats HELD (5 min)
2. POST /api/bookings/:id/payment-order   → Razorpay order (amount from our DB), saved in payments (CREATED)
3. Browser opens Razorpay checkout with { key: Key ID, order_id }
4. User pays
5a. Browser path:  checkout handler → POST /api/payments/verify ─┐
5b. Webhook path:  Razorpay → POST /api/webhooks/razorpay ───────┼─▶ confirmBooking(payment)
5c. Safety net:    reconcilePayments job asks Razorpay ──────────┘
6. Booking CONFIRMED, seats BOOKED, payment CAPTURED   (or refund — see below)
```

### 2. Create order (`createPaymentOrder`)
- Only my booking (404 otherwise), only PAYMENT_PENDING, only while the hold is valid.
- Amount = `bookings.amount_paise` (sum of seat prices at hold time). The browser never sends a price.
- **One order per booking** (UNIQUE booking_id, D-041): a repeat returns the same order.
- Razorpay is called **outside** any DB transaction (D-045); the order id is saved **before** the user pays.

### 5a. Browser path (`verifyBrowserPayment`)
1. Recompute `HMAC_SHA256(order_id + "|" + payment_id, key_secret)`; compare in constant time.
2. The order must belong to one of **my** bookings (404 otherwise).
3. Fetch the payment from Razorpay (the signature doesn't prove amount/status, D-046).
4. `confirmBooking(payment)`.

### 5b. Webhook path (`handleRazorpayWebhook`)
1. Route uses the **raw body** and sits before `express.json()` and the per-IP limit (D-047).
2. Verify `X-Razorpay-Signature` = `HMAC_SHA256(raw_body, webhook_secret)`.
3. Insert `X-Razorpay-Event-Id` into `webhook_events`; a finished duplicate → `duplicate` (D-048).
4. `payment.captured` / `order.paid` → `confirmBooking(payload.payment.entity)`; `payment.failed` → noted, hold kept.
5. Reply 200. Errors → 5xx → Razorpay retries.

### `confirmBooking(payment)` — one function, idempotent
Before the transaction (network calls, no locks held):
- unknown order → UNKNOWN_ORDER · amount/currency ≠ our record → AMOUNT_MISMATCH
- `authorized` → capture it · not `captured` → NOT_CAPTURED

In ONE transaction, locks: **booking → payment row → seats (ascending id)**:
| Situation | Result |
|---|---|
| this payment id already recorded | ALREADY_PROCESSED (second path / duplicate) — nothing changes |
| booking PAYMENT_PENDING or EXPIRED, show not started, every seat still ours or free | seats BOOKED, booking **CONFIRMED**, payment CAPTURED |
| … but a seat now belongs to someone else | our seats freed, booking **REFUNDED**, payment REFUND_PENDING |
| … but the show already started | booking REFUNDED, payment REFUND_PENDING |
| booking CANCELLED (released) / other closed state | booking unchanged, payment REFUND_PENDING |

After COMMIT: if REFUND_PENDING → `processRefund()`.

### Refunds (outbox pattern, D-042)
`REFUND_PENDING` is written in the **same transaction** as the reason (late payment, cancel).
The Razorpay refund call happens after COMMIT. If it fails, the row stays REFUND_PENDING and
`reconcilePayments` retries; before retrying it checks the payment's `amount_refunded` so a
refund whose response was lost isn't repeated. Payment status:
`CREATED → CAPTURED → REFUND_PENDING → REFUNDED`.

## Edge cases
| Case | Handling | Test |
|---|---|---|
| Tab closed after paying | webhook confirms | ✅ |
| Webhook lost / late | reconciliation asks Razorpay | ✅ |
| Webhook delivered twice | `webhook_events` PK → duplicate | ✅ |
| Browser + webhooks at the same time | first confirms, others ALREADY_PROCESSED | ✅ |
| Fake "payment succeeded" | signature mismatch → 400 | ✅ |
| Someone else's payment response | order not mine → 404 | ✅ |
| Amount tampering | amount from DB; paid amount compared | ✅ |
| Payment failed | hold kept; retry on same order until expiry (D-019) | ✅ |
| Paid after hold expired, seats free | CONFIRMED anyway | ✅ |
| Paid after hold expired, seat taken | REFUNDED + automatic refund | ✅ |
| Paid after releasing the hold | refund, booking stays CANCELLED | ✅ |
| Paid after show started | refund | ✅ |
| Cancel a confirmed booking | full refund | ✅ |
| Refund API down | REFUND_PENDING → retried → refunded once | ✅ |

## Development setup
- Razorpay test account; Key ID + Key Secret in `backend/.env` (you paste them yourself).
- ngrok gives `localhost:3000` a public HTTPS URL so Razorpay's webhooks can reach it:
  `ngrok http 3000` → register `https://<your-ngrok-url>/api/webhooks/razorpay` in the dashboard
  (Test Mode → Webhooks) with the secret from `.env` and events `payment.captured`,
  `payment.failed`, `order.paid`.
- If ngrok's URL changes after a restart, edit the webhook URL in the dashboard.
- ngrok inspector: `http://localhost:4040` shows every request Razorpay sent.

## Repeated attempts: the user closes everything and comes back
| Situation | What happens | Enforced by |
|---|---|---|
| Comes back while the hold is valid, clicks Pay again | **same Razorpay order** returned, popup reopens; Razorpay lets a failed/abandoned attempt be retried on the same order | UNIQUE(payments.booking_id) + lookup in `createPaymentOrder` |
| Double-clicks Pay / network retry of the same click | same response replayed | `Idempotency-Key` middleware |
| Tries to hold seats again for the same show instead | 409 ACTIVE_HOLD_EXISTS — pay or release the pending one first | partial UNIQUE index (one pending hold per user per show) |
| Comes back after the hold expired, didn't pay | 409 HOLD_EXPIRED on Pay; old booking becomes EXPIRED; selects seats again | `expires_at` check + lazy expiry |
| Paid, then closed the tab before the page heard back | webhook (or reconciliation) confirms; "My bookings" shows CONFIRMED | webhook + `confirmBooking()` |
| Paid twice from two tabs | Razorpay marks the order paid after one success; we record exactly one payment id per order and per booking | Razorpay order + UNIQUE(razorpay_payment_id) + row lock |
| Paid after the hold expired | late-payment rules: seats if still free, otherwise refund | `confirmBooking()` |

## Payment methods in test mode (what was observed on this account)
| Method | How to test | Note |
|---|---|---|
| Cards | Indian test cards only: Visa `4100 2800 0000 1007` or Mastercard `5500 6700 0000 1002`, any future expiry, any CVV → test bank page → Success. `4111 1111 1111 1111` counts as **international** and is rejected ("International cards are not supported") — new accounts accept domestic cards only | opens a pop-up window |
| Netbanking | pick a bank → Razorpay test page → Success / Failure | pop-up |
| Wallet | pick a wallet → test page → Success / Failure | pop-up |
| Pay Later | pick a provider → test page → Success / Failure | pop-up |
| UPI | only a QR is offered on this account (no UPI-ID field) | a test-mode QR **can't be paid by real UPI apps**; `success@razorpay` needs the UPI-ID ("collect") flow, which Razorpay enables per account. Our checkout asks for it (`config.display`), Razorpay ignores it here. Same server-side flow as every other method. |
