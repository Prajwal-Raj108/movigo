# Requirements

## Functional requirements

### Version 1 (stages 1–3)
**Users**
- Register with name, email, password; log in; see own profile.

**Catalog**
- List movies.
- List shows of a movie, filtered by date and city.
- See a show's details and its seat map (each seat: AVAILABLE / HELD / BOOKED, with
  expired holds shown as AVAILABLE).

**Holding seats**
- Select several seats locally, then hold them all with one request ("Proceed").
- A hold lasts **5 minutes** (proposed; configurable).
- All seats are held or none ("some seats were taken, please reselect").
- Max **10 seats** per booking; **one active hold per user per show** (proposed).
- Release a hold manually.

**Payment** (stage 2)
- Pay with Razorpay test mode; amount computed on the server.
- Booking confirmed via browser callback or webhook, whichever arrives first.
- Payment after hold expiry: get the seats if still free, otherwise automatic refund.

**Bookings**
- View my bookings and a single booking.
- Cancel a confirmed booking (rule proposed: not after show start — to confirm).

**Frontend** (stage 3)
- Movie list, show selection, seat map, checkout with countdown, my bookings.

### Later (stage 4+)
- Live seat map (Socket.IO), caching (Redis), load balancing (Nginx, 3 instances),
  load test (k6), Docker Compose, deployment, optional Google sign-in.

### Out of scope
Offers/coupons, reviews, food add-ons, full theatre admin panel, 24/7 monitoring.

## Non-functional requirements

| Requirement | Target |
|---|---|
| Correctness | **Zero double bookings** under any concurrency; no partial multi-seat holds |
| No deadlocks | Overlapping seat groups never deadlock (sorted locking) |
| Idempotency | Repeated requests (same key) never repeat side effects |
| Security | No IDOR; no enumeration; parameterized SQL; secrets only in `.env`; webhook signatures verified; amount server-side; passwords bcrypt-hashed |
| Robustness | Survives server restarts (no in-memory timers/locks); lost webhooks recovered by reconciliation |
| Scalability | Stateless servers → horizontal scaling behind a load balancer (stage 4) |
| Observability | Structured logs (pino); consistent error format |
| Testability | Automated concurrency tests prove the guarantees |
| Data | Money in integer paise; times in UTC |

## Open questions (to confirm with user)
- Cancellation rules (deadline before show? refund?)
- Max seats per booking (proposed 10)
- Hold duration (proposed 5 min)
- Payment-failure behaviour (proposed: keep hold until cancel/expiry — D-019)
- Project / repo name
