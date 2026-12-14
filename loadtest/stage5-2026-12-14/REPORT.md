# Stage 5 — Test report (correctness, concurrency, capacity)

> **Status: plan approved (2026-12-14); preparation (Part 0) done. No measured test has run yet, so no result
> in this file exists yet.**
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
| **Mixed load** | k6 starts a set number of **actions per second**: 90% are one browse request, 10% are one **booking attempt** (hold 1–4 seats on one popular show, released at once if won). A won attempt makes 2 requests (hold + release), so measured requests/s is a little above the action rate; both are reported. In mixed load, every browse request is about the popular show (its movie list, showtimes, details, seat map), like a blockbuster opening. |
| **Fixed-rate test** | k6 sends **one set number of requests per second** for the whole test. Used to **compare** (cache on vs off). Gives no maximum. |
| **Capacity test (step-up)** | The requests/s **goes up step by step** until a target fails. Gives the **breaking point** and the **safe limit**. |
| **Breaking point** | The lowest rate that failed a target, directly above the safe limit (at most 500 req/s above it for browse, 250 actions/s for mixed). |
| **Safe limit** | The highest rate where every target passed, **confirmed by running that rate a second time**. No untested gap wider than 500 (browse) / 250 (mixed) is left between the safe limit and the breaking point. |
| **Requests/s (req/s)** | Counted over the **measured part of a step only** (warm-up excluded). A **total** is always labelled *total*. |
| **p50 / p95 / p99** | 50% / 95% / 99% of requests finished within this time. |
| **Error** | A failed request: network error, no answer within **10 s**, 5xx, or any status the test does not expect. **409 "seat taken" and 409 "you already hold seats for this show" are correct answers in booking tests, not errors** (counted separately). |
| **Dropped iterations** | Requests k6 should have started but could not start on time, because all its VUs were still waiting for earlier answers (answers got slow). 1% or more = the step **fails**. Whether the API, the database or the shared laptop CPU made the answers slow is read from the recorded resources, not assumed. |

Not in this session (decided 2026-12-13): stress tests (pushing past the breaking point to see how it fails)
and the spike test.

---

## 3. Targets (agreed before any run)

| Target | Limit |
|---|---|
| Read requests (movies, showtimes, show, seat map) | **p95 < 200 ms** |
| Hold requests | **p95 < 500 ms** |
| Errors | **< 1%** of requests |
| The requested rate was really sent (answers came back fast enough for k6 to keep up) | dropped iterations **< 1%** |
| Correctness | **0** double-booked seats, **0** partial bookings, **0** orphan seats (SQL proof after every run that holds seats) |

A capacity step **passes** only if every target passes.

---

## 4. Setup (to be recorded exactly during the session)

**Machine:** MacBook Air, Apple M2, 8 cores, 8 GB RAM, macOS. k6 v2.4.0, Node v24.15.0, Docker 29.10.1.
Everything (k6, API, Postgres, Redis, Docker VM) runs on this one laptop. Laptop not used during runs.
**Power:** every run starts only on the charger with Low Power Mode off; the power source is recorded every 2 s.
A capacity step during which the power source changed is thrown away and run again; any other test is run again
as a whole.

**Data (same seed for both setups):** 5 movies, 3 theatres, 6 screens × 120 seats, 3 shows per screen per day
for the next 7 days. **The test database is rebuilt fresh (drop, create, migrate, seed) before every test**, so no
test is affected by rows (bookings, users, idempotency keys) an earlier test left behind. The seed only creates
shows that have not started yet, so a test that starts later in the day has a few fewer shows; the exact row
counts are recorded for every test (`db-reset.txt`, `rows_before` / `rows_after`).

**Setup A: one server (no Nginx, no Docker)**
- API on port 3100, `NODE_ENV=production`, `ENABLE_JOBS=false`, `LOG_LEVEL=warn`, DB pool 10 (default).
- Its own database `ticketing_load`, rebuilt fresh before every test (and before each of the two runs of #8 / #9).
- Homebrew Postgres 16 and Redis (database 2, flushed before each run).
- The Docker stack is **stopped** (`docker compose stop`, data kept) so its VM does not take CPU.

**Setup B: Docker (Nginx + 3 API servers + Postgres + Redis)**
- `docker compose up -d --build` (image always matches the code) with raised rate limits, `LOG_LEVEL=warn` and
  `METRICS_LOG_MS=1000`; requests to `http://localhost:8080`.
- Docker VM: 8 CPUs, 4 GB RAM. Uses its **own test database `marquee_load`** inside the Docker Postgres
  (`APP_DB=marquee_load`), rebuilt fresh before every Docker test. The normal database `marquee` is not touched.
- As in the normal Docker setup, api1 runs the background jobs (hold cleanup, payment reconciliation, show
  scheduler); in Setup A the jobs are off. With fresh data and holds released at once, they have almost nothing to do.
- The one-server API is stopped during Setup B runs. (The laptop's own Postgres/Redis stay on but idle.)

**Changed only for testing:** rate limits raised (`RATE_LIMIT_API/AUTH/HOLDS=10000000`); otherwise every VU,
all from one IP, would be blocked. Restored to normal after the session. Never raised on a real deployment.

**Stopped before the session (with your OK at that time):** the frontend dev server (:5173), the prototype
(:5174), the dev API (:3000), ngrok. Not ours: a MongoDB server (:27017) is running; it is idle, it will be
noted, and stopped only if you want.

---

## 5. What is measured, and how

| What | How | Where it ends up |
|---|---|---|
| Requests/s, p50/p95/p99, max, errors, dropped iterations, VUs used | k6 summary, exported as JSON per run/step (k6 may use up to 1,000 VUs for browse, 250 for booking) | `summary.json`, `k6.log` |
| CPU and memory of every process (API, Postgres, Redis, **k6 itself**) + whole-machine CPU | macOS `top`, one sample per second (100% = one full core) | `top.txt` |
| CPU and memory per container (Setup B) | `docker stats`, about one sample per second | `docker-stats.txt` |
| The API's own CPU, **event-loop delay** (extra delay beyond the planned tick, p50/p99/max; 0 = on time), memory, **DB pool** (in use / idle / **waiting**), **cache hits/misses** | New, off-by-default switch in the API (`METRICS_LOG_MS=1000`, D-071): one line per second per server | `api-metrics.jsonl` |
| Postgres connections (active / total) | `pg_stat_activity`, every 1 s (Setup B: every 2 s) | `pg.csv` |
| Cache hit ratio | The API's own cache counters (Redis's hit counters can't be used: the rate limiter also reads Redis) | `api-metrics.jsonl` |
| Correctness | `check-double-bookings.sql` after every run that holds seats | `sql-proof.txt` |
| Power source (charger / battery) and Low Power Mode | `pmset`, every 2 s | `power.csv` |
| The fresh database each test started from | drop + create + migrate + seed output, row counts | `db-reset.txt` |

Every run has its own folder `raw/<test>/<run>/` with the files above plus `result.json` (the numbers the
report uses, the measured time window, and the pass/fail verdict with reasons). The runner is
`loadtest/tools/stage5.py`; the measured window of each run is taken from the time k6 actually started.

**Which part ran out first (the bottleneck):** read from the step where targets fail: API CPU near 100% of one
core (Node runs JavaScript on one core), event-loop delay rising, DB pool *waiting* > 0 / Postgres CPU high, or
the whole machine busy (k6 and the system share the same 8 cores). Dropped iterations are a symptom (slow
answers), not a cause by themselves.

---

## 6. The tests, in run order

### Part 0 — Preparation (no measurements) — DONE 2026-12-14, log in §6a
- **0.1** Add the metrics switch to the API (`METRICS_LOG_MS`, off by default; no behaviour change), decision D-071,
  and run the Jest tests to show nothing broke.
- **0.2** New k6 scripts: `capacity.js` (step-up and fixed-rate, browse or mixed), `littles-law.js`,
  `dup-key.js`; sampler scripts in `loadtest/tools/`. Existing `race.js` and `check-double-bookings.sql` reused.
- **0.3** Smoke run of every script at a tiny load for 10 s, only to prove the scripts work. **Smoke results are
  not used in this report.**
- **0.4** *(first thing on the test day, not done yet)* Stop the processes listed in §4 (after asking), rebuild
  `ticketing_load` fresh, record row counts.

### 6a. Preparation log (2026-12-14)
- **Metrics switch** added (`backend/src/utils/runtimeMetrics.js`, D-071), off by default. 3 new Jest tests; each
  was checked by breaking the code on purpose (the test failed, then passed again after restoring). 63/63 pass.
- **Scripts:** `capacity.js`, `littles-law.js`, `dup-key.js`, `tools/tokens.mjs`, runner `tools/stage5.py`.
- **`ticketing_load` rebuilt** (126 shows, 15,120 show seats); it is rebuilt fresh again right before the session.
- **Smoke runs** (tiny loads, output kept outside the repo, **never used as results**) of every test T02–T16.
  Problems they found, all fixed before any real run:
  1. Node's event-loop histogram includes its own 10 ms sampling tick (idle read ≈ 10.4 ms instead of ≈ 0.4 ms).
     Now only the extra delay is reported; a test proves idle ≈ 0 and a 60 ms block ≈ 60 ms.
  2. Cache hit ratio: Redis's own counters also count rate-limiter reads → switched to the API's cache counters.
  3. Docker container CPU/memory was saved but not parsed → parser added (per container: api1–3, nginx,
     postgres, redis).
  4. The Docker image is now rebuilt on start (`--build`) so it always matches the code; `compose up --wait`
     replaced by an explicit health check of api1–3.
  5. Failover: the failed-request count is read exactly from k6 (not computed from a rounded rate).
- **Checks of the measuring itself:** forcing k6 to run out of VUs shows up as dropped iterations (now a fail, see
  item 6); cache-off runs show 0 cache lookups (cache really off); API CPU from `top` matched the API's own
  reading (6.0% vs 6.2%).
- Smoke runs added a few test users/bookings to the Docker database (30 race users, 1 duplicate-test user, 20
  booking users). Docker was restored to normal settings afterwards (rate limit 300, metrics off).
- **6. Decisions added before the runs (2026-12-14, your OK; they came out of a first attempt that was rolled back
  completely: its results deleted, the rows it wrote removed from the Docker database):**
  1. A step with **dropped iterations ≥ 1% fails**. (It had been marked "inconclusive: k6's limit". But k6 runs out
     of VUs when answers get slow, so that is the system's limit, not k6's.)
  2. **No gaps:** refining continues until the safe limit and the breaking point are ≤ 500 (browse) / 250 (mixed)
     apart; a failed confirm run reopens the search below it (§6 Part 3). Checked by `tools/ladder_selftest.py`.
  3. **Fresh database before every test**; Docker uses its own test database `marquee_load` (`APP_DB`,
     `docker-compose.yml`), so its normal data is never touched.
  4. **Charger enforced:** runs start only on the charger with Low Power Mode off; power recorded every 2 s; a step
     or test during which it changed is run again.
  All four were smoke-run (every test T02–T16, tiny loads, never used as results).

### Part 1 — Correctness (Jest)
| # | Test | Pass |
|---|---|---|
| 1 | `npm test`: all 63 backend tests (60 before Stage 5 + 3 for the metrics switch) (auth, holds all-or-none, bookings + IDOR → 404, concurrency one-winner + no deadlock, idempotency, payments, expiry, cache, show scheduler) | 63/63 pass |

### Part 2 — Concurrency under load, Setup A (one server)
| # | Test | Load | Pass |
|---|---|---|---|
| 2 | **Race:** 300 different users, one hold each, all at the same instant: 100 on the same seat, 100 on the same 3 seats, 100 on random overlapping pairs from 6 seats in random click order | 300 VUs, no pauses, 1 request each | Only 201/409 answers; exactly 1 winner for the single seat, exactly 1 for the 3-seat set (all 3 seats), ≤ 3 pair winners; SQL proof 0/0/0 |
| 3 | **Duplicate request:** one user sends the **same hold with the same Idempotency-Key 50 times at once** | 50 parallel requests | Exactly **1** booking created; every answer is 201 (same booking id) or 409 "request in progress"; SQL proof 0/0/0 |

### Part 3 — Capacity tests, Setup A (one server)
How every capacity test runs:
- Each **step** is its own short k6 run at a **fixed requests/s**: 15 s warm-up (not counted), then **60 s measured**.
- Steps go up until a target fails. Then **refining steps** halve the gap between the highest pass and the lowest
  fail until it is at most **500 req/s (browse) / 250 actions/s (mixed)**. The highest pass is then **run a second
  time** to confirm it; if that confirm run fails, that rate counts as a fail and the gap below it is closed the
  same way. A step that misses any target (including dropped ≥ 1%) is a fail. This search is checked by
  `loadtest/tools/ladder_selftest.py` (simulated servers with known limits).
- Cache-on runs start with an empty cache (warm-up fills it). Between steps: 15 s rest.
- Request mix, **browse**: each request is one of movies / showtimes / show / seat map (25% each), shows picked at random.
- Request mix, **mixed**: 90% of requests as browse; 10% are booking requests on **one popular show**
  (a hold of 1–4 random seats, then a release if it succeeded), using a pool of 1,000 test users.

| # | Test | Steps (req/s) |
|---|---|---|
| 4 | Browse capacity, **cache on** | 1,000 · 2,000 · 4,000 · then +2,000 per step until a target fails |
| 5 | Browse capacity, **cache off** | same ladder |
| 6 | Mixed capacity, **cache on** | 500 · 1,000 · 2,000 · then +1,000 per step until a target fails (**actions/s**; measured requests/s reported too) |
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
- Tests 12–16 write only to the test database `marquee_load`; offer to delete it (only with your yes).
- Fill in this report from `raw/`, generate `REPORT.pdf`, update README / interview notes / doubts to quote
  Stage 5 numbers, commit.

**Estimated time:** preparation ~30 min; runs about **3.5–4 hours** (capacity tests ~15–25 min each, soak 30 min);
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
