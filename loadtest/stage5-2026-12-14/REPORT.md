# Stage 5 — Test report (correctness, concurrency, capacity)

> **Status: PLAN, waiting for approval. No test has run yet. No result in this file exists yet.**
> Results sections are filled in only from this session's raw output (`raw/`). The folder date is the
> planned session date; if the session runs on another day, the folder is renamed.

Old session (Stage 4, kept only as a record): `loadtest/stage4-2026-12-11/RESULTS.md`.

---

## 1. Summary
*(filled in after the session: key numbers in one table, measured and estimated kept apart,
plus what is safe to say in an interview)*

---

## 2. Terms used in this report (one meaning each)

| Term | Meaning here |
|---|---|
| **Virtual user (VU)** | One simulated user run by k6. Not a person. |
| **Real-user estimate** | Calculated from a **measured capacity** with Little's Law, assuming a person sends one request every **5 s**. Always labelled *estimate*. |
| **With pauses / without pauses** | Whether a VU waits between requests. Stated for every test. |
| **Browse load** | Reads only: movies, showtimes, show details, seat map. |
| **Mixed load** | 90% of requests are browse requests, 10% are booking requests (hold + release), at the same time. |
| **Fixed-rate test** | k6 sends **one set number of requests per second** for the whole test. Used to **compare** (cache on vs off). Gives no maximum. |
| **Capacity test (step-up)** | The requests/s **goes up step by step** until a target fails. Gives the **breaking point** and the **safe limit**. |
| **Breaking point** | The first step where a target fails. |
| **Safe limit** | The highest step where every target passed, confirmed by running that step a second time. |
| **Requests/s (req/s)** | Counted over the **measured part of a step only** (warm-up excluded). A **total** is always labelled *total*. |
| **p50 / p95 / p99** | 50% / 95% / 99% of requests finished within this time. |
| **Error** | A failed request: network error, timeout, 5xx, or any status the test does not expect. **409 "seat taken" and 409 "you already hold seats for this show" are correct answers in booking tests, not errors** (counted separately). |
| **Dropped iterations** | Requests k6 was asked to send but could not (it ran out of VUs). If this is above 1%, the step measured **k6's limit, not the server's**, and is marked *inconclusive*. |

Not in this session (decided 2026-12-13): stress tests (pushing past the breaking point to see how it fails)
and the spike test.

---

## 3. Targets (agreed before any run)

| Target | Limit |
|---|---|
| Read requests (movies, showtimes, show, seat map) | **p95 < 200 ms** |
| Hold requests | **p95 < 500 ms** |
| Errors | **< 1%** of requests |
| k6 able to send the requested load | dropped iterations **< 1%** |
| Correctness | **0** double-booked seats, **0** partial bookings, **0** orphan seats (SQL proof after every run that holds seats) |

A capacity step **passes** only if every target passes.

---

## 4. Setup (to be recorded exactly during the session)

**Machine:** MacBook Air, Apple M2, 8 cores, 8 GB RAM, macOS. k6 v2.4.0, Node v24.15.0, Docker 29.10.1.
Everything (k6, API, Postgres, Redis, Docker VM) runs on this one laptop. Laptop on charger, not used during runs.

**Data (same seed for both setups):** 5 movies, 3 theatres, 6 screens × 120 seats, 3 shows per screen per day
for the next 7 days. Exact row counts are recorded before the first run.

**Setup A: one server (no Nginx, no Docker)**
- API on port 3100, `NODE_ENV=production`, `ENABLE_JOBS=false`, `LOG_LEVEL=warn`, DB pool 10 (default).
- Its own database `ticketing_load`, **dropped and rebuilt fresh** (migrate + seed) before the session.
- Homebrew Postgres 16 and Redis (database 2, flushed before each run).
- The Docker stack is **stopped** (`docker compose stop`, data kept) so its VM does not take CPU.

**Setup B: Docker (Nginx + 3 API servers + Postgres + Redis)**
- `docker compose up -d` with raised rate limits and `LOG_LEVEL=warn`, requests to `http://localhost:8080`.
- Docker VM: 8 CPUs, 4 GB RAM. Uses the existing `marquee` database (demo data kept; test users are added,
  as in Stage 4).
- The one-server API is stopped during Setup B runs.

**Changed only for testing:** rate limits raised (`RATE_LIMIT_API/AUTH/HOLDS=10000000`); otherwise every VU,
all from one IP, would be blocked. Restored to normal after the session. Never raised on a real deployment.

**Stopped before the session (with your OK at that time):** the frontend dev server (:5173), the prototype
(:5174), the dev API (:3000), ngrok. Not ours: a MongoDB server (:27017) is running; it is idle, it will be
noted, and stopped only if you want.

---

## 5. What is measured, and how

| What | How | Where it ends up |
|---|---|---|
| Requests/s, p50/p95/p99, max, errors, dropped iterations, VUs used | k6 summary, exported as JSON per run/step | `raw/<test>/…json` |
| CPU % and memory of the API process(es), Postgres, Redis, **k6 itself** | Setup A: `ps` sampled every 1 s. Setup B: `docker stats` every 2 s (+ `ps` for k6) | `raw/<test>/resources.csv` |
| Node **event-loop delay** (p50/p99/max), heap/RSS, **DB pool** (in use / idle / **waiting**) | New, off-by-default switch in the API (`METRICS_LOG_MS=1000`) logs one line per second | `raw/<test>/api-metrics.log` |
| Postgres connections (active / total) | `pg_stat_activity`, every 1 s | `raw/<test>/resources.csv` |
| Cache hit ratio | Redis `keyspace_hits` / `keyspace_misses`, before and after each run | `raw/<test>/redis-info.txt` |
| Correctness | `check-double-bookings.sql` after every run that holds seats | `raw/<test>/sql-proof.txt` |

**Which part ran out first (the bottleneck):** read from the step where targets fail: API CPU near 100% of one
core (Node runs JavaScript on one core), event-loop delay rising, DB pool *waiting* > 0 / Postgres CPU high, or
k6 CPU high / dropped iterations (then the result is k6's limit, not the server's).

---

## 6. The tests, in run order

### Part 0 — Preparation (no measurements)
- **0.1** Add the metrics switch to the API (`METRICS_LOG_MS`, off by default; no behaviour change), decision D-071
  (recorded then), and run the 60 Jest tests to show nothing broke.
- **0.2** New k6 scripts: `capacity.js` (step-up and fixed-rate, browse or mixed), `littles-law.js`,
  `dup-key.js`; sampler scripts in `loadtest/tools/`. Existing `race.js` and `check-double-bookings.sql` reused.
- **0.3** Smoke run of every script at a tiny load for 10 s, only to prove the scripts work. **Smoke results are
  not used in this report.**
- **0.4** Stop the processes listed in §4 (after asking), rebuild `ticketing_load`, record row counts.

### Part 1 — Correctness (Jest)
| # | Test | Pass |
|---|---|---|
| 1 | `npm test`: all 60 backend tests (auth, holds all-or-none, bookings + IDOR → 404, concurrency one-winner + no deadlock, idempotency, payments, expiry, cache, show scheduler) | 60/60 pass |

### Part 2 — Concurrency under load, Setup A (one server)
| # | Test | Load | Pass |
|---|---|---|---|
| 2 | **Race:** 300 different users, one hold each, all at the same instant: 100 on the same seat, 100 on the same 3 seats, 100 on random overlapping pairs from 6 seats in random click order | 300 VUs, no pauses, 1 request each | Only 201/409 answers; exactly 1 winner for the single seat, exactly 1 for the 3-seat set (all 3 seats), ≤ 3 pair winners; SQL proof 0/0/0 |
| 3 | **Duplicate request:** one user sends the **same hold with the same Idempotency-Key 50 times at once** | 50 parallel requests | Exactly **1** booking created; every answer is 201 (same booking id) or 409 "request in progress"; SQL proof 0/0/0 |

### Part 3 — Capacity tests, Setup A (one server)
How every capacity test runs:
- Each **step** is its own short k6 run at a **fixed requests/s**: 15 s warm-up (not counted), then **60 s measured**.
- Steps go up until a target fails. Then one **refining** step halfway between the last pass and the first fail,
  and the **safe limit step is run a second time** to confirm it.
- Cache-on runs start with an empty cache (warm-up fills it). Between steps: 15 s rest.
- Request mix, **browse**: each request is one of movies / showtimes / show / seat map (25% each), shows picked at random.
- Request mix, **mixed**: 90% of requests as browse; 10% are booking requests on **one popular show**
  (a hold of 1–4 random seats, then a release if it succeeded), using a pool of 1,000 test users.

| # | Test | Steps (req/s) |
|---|---|---|
| 4 | Browse capacity, **cache on** | 1,000 · 2,000 · 4,000 · then +2,000 per step until a target fails |
| 5 | Browse capacity, **cache off** | same ladder |
| 6 | Mixed capacity, **cache on** | 500 · 1,000 · 2,000 · then +1,000 per step until a target fails |
| 7 | Mixed capacity, **cache off** | same ladder |

Reported for each: breaking point, safe limit, req/s, p50/p95/p99 per request type, errors, 409 share (mixed),
VUs used, CPU/memory/event-loop/DB pool at each step, bottleneck, SQL proof (mixed), and the **real-user estimate**
= safe limit × (average response time + 5 s).

### Part 4 — Fixed-rate comparisons, Setup A
Same request mix as Part 3, **one fixed rate for both runs**: **50% of the cache-off safe limit** (so both runs are
under their limit and the only difference is the cache). 15 s warm-up + **120 s measured**.

| # | Test |
|---|---|
| 8 | Browse at the fixed rate: cache on vs cache off (2 runs) |
| 9 | Mixed at the fixed rate: cache on vs cache off (2 runs; SQL proof after each) |

Reported: p50/p95/p99 per request type, errors, CPU of API and Postgres, cache hit ratio. (Requests/s is the
same in both runs by design, so the comparison is about **speed and resource use**.)

### Part 5 — Little's Law check, Setup A
| # | Test | Load | Pass |
|---|---|---|---|
| 10 | 1,000 VUs; each sends **one browse request, then pauses 5 s**, and repeats | 30 s ramp-up (not counted) + **180 s measured** | Measured req/s within **±5%** of the prediction 1,000 ÷ (average response time + 5 s) ≈ 200 req/s |

### Part 6 — Soak, Setup A
| # | Test | Load | Pass |
|---|---|---|---|
| 11 | Mixed load, cache on, held for a long time | **50% of the mixed cache-on safe limit**, **30 min** | Every 5-min window meets the targets; p95 does not keep rising; API memory does not keep growing after warm-up; SQL proof 0/0/0 |

### Part 7 — Setup B (Docker: Nginx + 3 servers)
| # | Test | Load | Pass |
|---|---|---|---|
| 12 | **Race** (same as #2), holds spread over 3 servers | 300 VUs | same as #2 |
| 13 | **Duplicate request** (same as #3), the 50 copies spread over 3 servers | 50 parallel | same as #3 |
| 14 | **Browse capacity, cache on**, 3 servers | same method and ladder as #4 | breaking point / safe limit found |
| 15 | **Mixed capacity, cache on**, 3 servers | same method and ladder as #6 | breaking point / safe limit found |
| 16 | **Failover:** stop api2 at 60 s, start it at 90 s (down ~30 s) | fixed rate = **50% of the #14 safe limit**, browse mix, **180 s** | Failed requests reported exactly (target: 0); error timeline per 10 s; Nginx error log; p95 per 10 s |

On one laptop, 3 servers share the same 8 cores (and run inside Docker's VM with an extra Nginx hop), so #14/#15
are expected to be **lower** than one server. They show how the architecture behaves, not more hardware.

### Part 8 — Wrap-up
- Restore normal rate limits; restart the dev servers if you want them.
- Offer to delete the test users/bookings that tests 12–16 add to the Docker database (only with your yes).
- Fill in this report from `raw/`, generate `REPORT.pdf`, update README / interview notes / doubts to quote
  Stage 5 numbers, commit.

**Estimated time:** preparation ~30 min; runs about **2.5–3 hours** (capacity tests ~15 min each, soak 30 min);
writing the report afterwards. The laptop should not be used for anything else during the runs.

---

## 7. Results
*(pending: one section per test, in the order of §6, each with: what was run (exact command), result table,
pass/fail against §3, resource readings, what it means, link to its raw files)*

## 8. Capacity: breaking points, safe limits, bottlenecks, real-user estimates
*(pending)*

## 9. Comparisons (cache on vs off; 1 server vs 3; browse vs mixed)
*(pending)*

## 10. Correctness proof (Jest + every SQL check)
*(pending)*

## 11. Limits of this testing
*(pending; at least: one laptop runs both k6 and the system; no real network; laptop ≠ server hardware; the 5 s
pause in the real-user estimate is an assumption)*

## 12. How to repeat it
*(pending: exact commands, in order)*

## 13. Traceability
*(pending: every number in this report → the raw file it came from)*
