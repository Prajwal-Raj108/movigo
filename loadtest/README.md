# Load tests (k6)

What and why: `docs/concepts.md` §43. Results: Stage 5 (current) [stage5-2026-12-14/REPORT.md](stage5-2026-12-14/REPORT.md) · Stage 4 (old record) [stage4-2026-12-11/RESULTS.md](stage4-2026-12-11/RESULTS.md).

| File | What it is |
|---|---|
| `race.js` | **Race test**: N different users each send ONE hold at the same instant, for the same single seat, the same set of 3, or overlapping pairs in random order. Pass = only 201/409 answers. |
| `check-double-bookings.sql` | **Proof** after the race: double-booked seats, partial bookings, orphan seats (all must be 0). |
| `browse.js` | **Browse test**: movies → showtimes → seat map. `THINK=0` removes pauses (a heavy fixed load, **not** a stress test: users ramp up to the set number in 10 s and then stay there; the load is never pushed higher). Run with the cache on and off. Also used for **failover** (stop a server mid-run). |
| `mixed.js` | **Mixed**: 90% browsing + 10% booking/releasing on one show, at the same time. |
| `lib.js` | Shared helpers (register users, pick a show, hold, release). |
| `capacity.js` | **Stage 5.** Fixed **rate** (requests/s, or actions/s in mixed): one capacity step, a cache on/off comparison, the soak, or the failover run. Warm-up not counted; results tagged `phase=measure`. |
| `littles-law.js` | **Stage 5.** 1,000 users, one request then a 5 s pause each: checks requests/s ≈ users ÷ (response time + pause). |
| `dup-key.js` | **Stage 5.** One user sends the same hold with the same Idempotency-Key 50 times at once: exactly one booking. |
| `tools/stage5.py` | **Stage 5 runner**: starts the system, runs a test (T01–T16), samples CPU/memory/DB/event loop, judges pass/fail, saves `stage5-*/raw/`. `--smoke` = tiny trial run, saved outside the repo. |
| `tools/ladder_selftest.py` | Stage 5: checks the capacity search (no load needed) against simulated servers with known limits; must print ALL OK. |
| `tools/tokens.mjs` | Stage 5 helper: creates the booking test users and writes fresh JWTs (kept outside the repo). |

`race.js`, `browse.js`, `mixed.js` were the Stage 4 scripts; Stage 5 reuses `race.js` and the SQL proof.

## Stage 5 (current): one command per test
```bash
python3 loadtest/tools/stage5.py T04            # e.g. browse capacity, cache on, one server
python3 loadtest/tools/stage5.py T08 --rate N   # tests that need a rate from an earlier test
```
Each test rebuilds its own fresh database first (`ticketing_load`, or `marquee_load` inside Docker) and only runs
on the charger (it waits otherwise).
The test list, order and rates are in [stage5-2026-12-14/REPORT.md](stage5-2026-12-14/REPORT.md) §6.
Below: the Stage 4 way of running the old scripts by hand.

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
