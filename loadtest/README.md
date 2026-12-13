# Load tests (k6)

What and why: `docs/concepts.md` §43. Results: Stage 5 (current) [stage5-2026-12-14/REPORT.md](stage5-2026-12-14/REPORT.md) · Stage 4 (old record) [stage4-2026-12-11/RESULTS.md](stage4-2026-12-11/RESULTS.md).

| File | What it is |
|---|---|
| `race.js` | **Race test**: N different users each send ONE hold at the same instant, for the same single seat, the same set of 3, or overlapping pairs in random order. Pass = only 201/409 answers. |
| `check-double-bookings.sql` | **Proof** after the race: double-booked seats, partial bookings, orphan seats (all must be 0). |
| `browse.js` | **Browse test**: movies → showtimes → seat map. `THINK=0` removes pauses (a heavy fixed load, **not** a stress test: users ramp up to the set number in 10 s and then stay there; the load is never pushed higher). Run with the cache on and off. Also used for **failover** (stop a server mid-run). |
| `mixed.js` | **Mixed**: 90% browsing + 10% booking/releasing on one show, at the same time. |
| `lib.js` | Shared helpers (register users, pick a show, hold, release). |

## Against Docker (Nginx + 3 APIs) — http://localhost:8080
```bash
RATE_LIMIT_API=10000000 RATE_LIMIT_AUTH=10000000 RATE_LIMIT_HOLDS=10000000 docker compose up -d --build
k6 run -e VUS=300 loadtest/race.js
docker compose exec -T postgres psql -U marquee -d marquee < loadtest/check-double-bookings.sql
k6 run -e VUS=200 loadtest/browse.js
k6 run -e VUS=300 loadtest/mixed.js
```
Cache off: add `CACHE_ENABLED=false` to the `docker compose up` line.
Failover: start `browse.js`, then in another terminal `docker compose stop api2` (and `start api2` later).
Afterwards restore normal limits: `docker compose up -d` (without the variables).

## Against one local server (baseline) — http://localhost:3100
Uses a separate database so test users never touch dev data:
```bash
createdb ticketing_load
DATABASE_URL=postgres://$USER@localhost:5432/ticketing_load node backend/src/db/setup.js
cd backend && PORT=3100 DATABASE_URL=postgres://$USER@localhost:5432/ticketing_load \
  REDIS_URL=redis://localhost:6379/2 ENABLE_JOBS=false LOG_LEVEL=warn \
  RATE_LIMIT_API=10000000 RATE_LIMIT_AUTH=10000000 RATE_LIMIT_HOLDS=10000000 node src/server.js
k6 run -e BASE_URL=http://localhost:3100 -e VUS=300 loadtest/race.js
psql ticketing_load < loadtest/check-double-bookings.sql
```

**Never** raise the rate limits on a real deployment; they protect logins and seats.
