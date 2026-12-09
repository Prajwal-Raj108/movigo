# Frontend — marquee.

React (Vite) app for the ticket booking system. Plain JavaScript, plain CSS, no UI library.
Design: modern red/black cinematic theme with the popcorn bucket as the signature moment
(approved from the prototype in `../prototype`).

## Run
```bash
cd backend && npm run dev     # API on http://localhost:3000 (needs Postgres)
cd frontend && npm run dev    # app on http://localhost:5173
```
Demo login (from the seed): `demo@example.com` / `demo12345`.
Test payment: card `4100 2800 0000 1007`, any future expiry, any CVV (Razorpay test mode).

`VITE_API_URL` overrides the API address (default `http://localhost:3000`). The backend's
`CORS_ORIGIN` must match the frontend's origin.

## Screens → API
| Screen | Route | API |
|---|---|---|
| Home (movies, featured, language filter) | `/` | `GET /api/movies`, `GET /api/cities`, `GET /api/movies/:id/shows?city=` |
| Search | header / `/search` | movies list (client-side filter) |
| Movie details | `/movie/:id` | `GET /api/movies/:id`, shows in the city |
| Showtimes (7-day strip, per theatre, seats left) | `/movie/:id/shows` | `GET /api/movies/:id/shows?city=` |
| Seat map → Buy | `/show/:id/seats` | `GET /api/shows/:id`, `GET /api/shows/:id/seats`, `POST /api/shows/:id/holds` 🔁 |
| Checkout (timer, Razorpay, release) | `/checkout/:bookingId` | `GET /api/bookings/:id`, `POST …/payment-order` 🔁, `POST /api/payments/verify`, `DELETE …/hold` |
| Booking / ticket (polls after payment, cancel) | `/booking/:id` | `GET /api/bookings/:id`, `POST …/cancel` |
| My tickets (pending, upcoming, past) | `/bookings` | `GET /api/bookings`, pay / release / cancel |
| Sign in / create account / session | modal | `POST /api/auth/login`, `POST /api/auth/register`, `GET /api/auth/me` |

🔁 = sends an `Idempotency-Key`.

## How the hard cases are handled
| Case | What the user sees |
|---|---|
| Seat taken between viewing and Buy (409 SEATS_TAKEN) | that seat flashes red, is removed from the selection, map reloads |
| Already holding seats for this show (409 ACTIVE_HOLD_EXISTS) | dialog: pay for those, or release them and hold the new ones |
| Network drop / 5xx on Buy or Pay | automatic retry with the **same** idempotency key, then a "try again" message |
| Hold runs out (timer 0 or 409 HOLD_EXPIRED) | "hold ran out" + pick seats again |
| Payment fails in Razorpay | message; the seats stay held, so the user can retry |
| Verify call fails or is slow after paying | "Confirming your payment" + polling until the webhook confirms |
| Late payment → refunded (seats gone) | booking shows "Payment refunded" with the reason |
| Cancel | confirm dialog → seats freed, refund state shown (in progress / refunded) |
| Session expired (401) | login modal on the same page; the interrupted action continues after sign-in |
| Show started / sold out | booking disabled / time shown as sold out |

More: `docs/concepts.md` §37 and decisions D-052…D-058.

## Structure
```
src/
  main.jsx, App.jsx        routes
  store.jsx                user, city, movies, login modal, toast
  lib/api.js               the one fetch wrapper (auth, errors, retries)
  lib/format.js            paise → ₹, UTC → IST, status labels
  lib/useApi.js            load data for a page (loading / error / reload)
  lib/razorpay.js          loads Razorpay's checkout script on demand
  components/              Cinema (popcorn, poster, seat, icons, barcode), Layout, Feedback
  pages/                   Home, Movie, Shows, Seats, Checkout, Booking, Bookings
```
