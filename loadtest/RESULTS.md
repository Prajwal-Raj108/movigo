# Load test results

How to run: [README.md](README.md). What each test means: `docs/concepts.md` §43.

**Machine:** MacBook Air, Apple M2 (8 cores), 8 GB RAM. k6, Postgres, Redis and the API all ran on
the **same laptop**, competing for CPU, so the numbers are **relative** (cache on vs off, 1 vs 3
servers), not production capacity. Rate limits were raised for these runs only (otherwise every
virtual user, all from one IP, would be blocked after 300 requests).

---

## Run 1 — one API server, no Nginx (baseline), 2026-12-11
Local server on port 3100, separate database `ticketing_load`, Redis database 2.

### Race test (correctness) — `race.js`, 300 users, one hold each, all at once
| What | Result |
|---|---|
| Groups | 100 × same single seat · 100 × same set of 3 · 100 × random overlapping pairs (6-seat pool, random click order) |
| Winners | **5**: 1 (single seat) + 1 (all 3 of the set) + 3 (non-overlapping pairs). Every other user got 409 "taken" |
| Unexpected responses (not 201/409) | **0** |
| Deadlocks / 5xx | **0** |
| Hold latency | p95 **122 ms** (300 holds contending for the same rows) |
| **SQL proof** (`check-double-bookings.sql`) | **0** double-booked seats · **0** partial bookings · **0** orphan seats |

### Browse test (performance) — `browse.js`
| Mode | Cache | Requests | Requests/s | Seat map p95 | Errors |
|---|---|---|---|---|---|
| 200 users, realistic pauses, 30 s | off | 59,630 | 1,306 | 2.42 ms | 0% |
| 200 users, realistic pauses, 30 s | **on** | 60,106 | 1,318 | **0.80 ms** | 0% |
| 100 users, **no pauses** (stress), 20 s | off | 299,158 | 8,543 | 19.4 ms | 0% |
| 100 users, **no pauses** (stress), 20 s | **on** | 439,522 | **12,551 (+47%)** | **12.6 ms** | 0% |

With pauses, requests/s is set by the users' pace, so only latency differs (cache: ~3× faster
seat maps). Under stress the cache lets one server handle ~47% more requests.

### Mixed test — `mixed.js`, 300 users (270 browsing, 30 booking + releasing), 30 s, one show
| What | Result |
|---|---|
| Requests | 52,210 (1,607/s), **0** failed, **0** unexpected |
| Seat map p95 | 2.16 ms (cache cleared on every hold/release via NOTIFY, rebuilt on the next read) |
| Hold p95 | 11.1 ms |
| **SQL proof** | **0 / 0 / 0** |

---

## Run 2 — Docker: Nginx + 3 API servers + Postgres + Redis
*To be filled in when Docker Desktop is installed.*
