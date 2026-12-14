# Stage 5 — Test report (correctness, concurrency, capacity)

> **Status: done (2026-12-14).** All 16 tests ran in one session, 16:15–18:54 IST, on the charger the whole
> time. Every number below comes from this session's raw output (`raw/`, committed); §13 says which file.

Old session (Stage 4, kept only as a record): `loadtest/stage4-2026-12-11/RESULTS.md`.

---

## 1. Summary

**Every test passed its own check.** Correctness: 63/63 Jest tests; **0 double-booked seats, 0 partial bookings,
0 orphan seats** in every SQL check (10 checks, about 1.7 million hold requests in total, §10). Capacity: every
breaking point and safe limit was found with no gap wider than 500 (browse) / 250 (mixed).

### Measured (one laptop: MacBook Air M2, 8 GB; k6 runs on the same laptop)

| What | One server | Docker: Nginx + 3 servers |
|---|---|---|
| Browse, cache on: **safe limit** (breaks at) | **12,500 req/s** (13,000) | **4,000 req/s** (4,500) |
| Browse, cache off: safe limit (breaks at) | **6,500 req/s** (7,000) | not tested |
| Mixed (90% browse / 10% booking), cache on | **9,000 actions/s** = 9,201 req/s (9,250) | **2,250 actions/s** = 2,399 req/s (2,500) |
| Mixed, cache off | **4,500 actions/s** = 4,683 req/s (4,750) | not tested |
| Race: 300 users at once on the same seats | exactly 1 winner per seat, 0 errors | same |
| Same request sent 50 times at once (one Idempotency-Key) | 1 booking | 1 booking |
| Cache effect at one fixed browse rate (3,250 req/s) | read p95 **0.34 ms** (on) vs **1.36 ms** (off); Postgres CPU 0% vs 100% | — |
| 30-minute soak at 4,500 actions/s (≈ 4,900 req/s) | 8.8 million requests, **0 errors**, 0/0/0, memory flat | — |
| Failover: one of 3 servers stopped for 30 s at 2,000 req/s | — | **0 failed of 359,931 requests** |
| Little's Law check (1,000 VUs, 5 s pause) | predicted 199.92, measured 199.89 req/s (−0.01%) | — |

### Estimated (not measured)
Real users the safe limit could serve if each person sends **one request every 5 s** (Little's Law, checked by
T10): **≈ 62,000** (browse, cache on, one server); **≈ 46,000** (mixed, cache on, one server); **≈ 12,000**
(mixed, 3 servers in Docker on the same laptop). This is an estimate based on an assumed user pace (§8).

### What limited it (from the recorded resources, §8)
- **One server, cache on:** the API's CPU (Node runs our JavaScript on **one core**; it sat at ~100%) while
  the laptop was only ~37–62% busy.
- **One server, cache off:** the database: Postgres at ~300–360% CPU and about 1,000 or more requests waiting for one of
  the API's **10 pool connections**.
- **Docker:** the **whole laptop's CPU** (84–97% busy): 3 API servers, Nginx, Postgres, Redis, Docker's VM and k6
  all share the same 8 cores. That is why 3 servers scored **lower** than 1 here; it shows the architecture works
  (and survives a server dying), not that it is faster on one laptop.

### One-liners to learn (for interviews)
1. "Every test started from a fresh copy of the database, on the charger, with the laptop idle."
2. "I found the breaking point by stepping the load up, then halving the gap, and confirmed the safe limit by
   running it twice."
3. "On one server with Redis caching: about 12,500 browse requests/s and 9,000 mixed actions/s with p95 under
   200 ms; caching roughly doubled capacity."
4. "Across about 1.7 million hold requests, including 300 users hitting the same seats at once, there were
   zero double bookings: the database's atomic conditional update is the guarantee."
5. "50 copies of the same request with one idempotency key created exactly one booking."
6. "Stopping one of three servers behind Nginx for 30 s failed 0 of 360,000 requests; Nginx retried on the others."
7. "On one laptop, 3 servers were slower than 1 because they share the same CPU; the multi-server test proves
   correctness and failover, not speed."
8. "Little's Law predicted the throughput within 0.01%, which is what my real-user estimates are based on."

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
  *(After the session the app was renamed **Movigo** (D-072): the Docker project, database and user are now
  `movigo`, the test database `movigo_load`. This report and `raw/` keep the names that were used during the runs.)*
- As in the normal Docker setup, api1 runs the background jobs (hold cleanup, payment reconciliation, show
  scheduler); in Setup A the jobs are off. With fresh data and holds released at once, they have almost nothing to do.
- The one-server API is stopped during Setup B runs. (The laptop's own Postgres/Redis stay on but idle.)

**Changed only for testing:** rate limits raised (`RATE_LIMIT_API/AUTH/HOLDS=10000000`); otherwise every VU,
all from one IP, would be blocked. Restored to normal after the session. Never raised on a real deployment.

**Stopped before the session (with your OK at that time):** the frontend dev server (:5173), the prototype
(:5174), the dev API (:3000), ngrok, and a MongoDB server (:27017, not part of this project). All were started
again after the session. Recorded at the start (`raw/ENVIRONMENT.txt`): those ports free, Docker containers
stopped, charger on, battery 100%, Low Power Mode off, no thermal warning; GUI apps left open but unused
(Safari, Notes, Calendar, Terminal, Docker Desktop, Claude).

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
- **0.4** *(done 2026-12-14 16:14)* Stopped the processes listed in §4 (after asking), recorded the environment.
  The database is rebuilt fresh by the runner before every test.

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

Each test below: **what it does inside** (step by step), the result, and its raw folder. Every test started from
a freshly rebuilt database (114 shows, 13,680 show seats, 1 user; `db-reset.txt` in each folder) and ran on the
charger with Low Power Mode off (`power.csv`). Command for every test: `python3 -I loadtest/tools/stage5.py <T>`
(plus `--rate` where shown).

### T01 — Jest (correctness of the code) · `raw/T01/`
**Inside:** runs `npm test` in `backend/` against the separate `ticketing_test` database. The 63 tests call the real
API in-process (supertest) and check: register/login, holds all-or-none, two users racing for one seat (one winner),
overlapping multi-seat holds (no deadlock), idempotency replay, ownership (someone else's booking → 404), hold
expiry, payment signature checks + webhook dedupe + late-payment refund, cache invalidation, the show scheduler,
and the metrics switch.
**Result: 63 passed, 63 total. Pass.**

### T02 — Race on the same seats, one server · `raw/T02/`
**Inside:** k6 registers 300 users, picks one show, and picks 10 of its seats: S0 (single), S1–S3 (a set),
S4–S9 (a pool). All 300 VUs then send **one hold each at the same instant**: 100 want S0; 100 want all of S1–S3;
100 want a random pair from S4–S9, listed in random order (so different requests ask for the same seats in
different orders: the deadlock case). Every answer must be 201 (won) or 409 (taken). Afterwards the SQL check
looks at the database itself.
**Result:** 5 holds won (1 for S0, 1 for the set, 3 pairs: the most possible from 6 seats), **0 unexpected answers**,
0 failed of 607 requests (setup included), hold p95 130 ms with all 300 arriving together, SQL **0/0/0**. **Pass.**

### T03 — Same request 50 times at once, one server · `raw/T03/`
**Inside:** one user sends the **same hold with the same `Idempotency-Key`** 50 times in parallel. The first insert
of the key into `idempotency_keys` wins (UNIQUE); the others see the key and answer either 409 "request in
progress" (first one not finished yet) or 201 with the stored answer (a replay).
**Result:** 1 × 201 (created), 49 × 409 in progress; database: **1 booking, 1 key row**; SQL 0/0/0. **Pass.**

### T04–T07 — Capacity, one server · `raw/T04/` … `raw/T07/`
**Inside (all four):** the runner starts the API on :3100, then runs **steps**. Each step is a separate k6 run that
sends a **fixed number of new requests per second** for 15 s warm-up + 60 s measured (open model: k6 starts
requests on a clock, it does not wait for answers before starting the next one; each in-flight request occupies
one VU, up to 1,000 per scenario). After each step the runner reads k6's numbers and the samplers (CPU, event
loop, DB pool, Postgres connections, power), judges it against the targets (§3) and decides the next rate (§6 Part 3).
- **Browse** (T04/T05): each request is one of movies / showtimes / show / seat map, 25% each, random show.
- **Mixed** (T06/T07): per second, k6 starts N **actions**: 90% one browse request about one popular show, 10% a
  booking attempt (a random user holds 1–4 random seats of that show, released at once if won). Measured req/s is
  higher than N because a won attempt is 2 requests. SQL check at the end.
- Cache on = Redis caching of reads; cache off = every read goes to Postgres.

Step tables (req/s measured; times in ms; "API CPU" 100% = one full core; "pool wait" = most requests waiting at
once for one of the API's 10 database connections; ✔ pass, ✘ fail with the reason):

**T04 — Browse, cache on**

| Step | Rate | req/s | read p95 | read p99 | dropped | API CPU | Postgres CPU | laptop busy | |
|---|---|---|---|---|---|---|---|---|---|
| up | 1,000 | 1,000 | 0.70 | 0.79 | 0% | 22% | 0% | 14% | ✔ |
| up | 2,000 | 2,000 | 0.42 | 0.47 | 0% | 27% | 0% | 15% | ✔ |
| up | 4,000 | 4,000 | 0.29 | 0.62 | 0% | 50% | 0% | 19% | ✔ |
| up | 6,000 | 5,952 | 0.33 | 2.02 | 0.81% | 72% | 0% | 32% | ✔ |
| up | 8,000 | 8,000 | 0.43 | 2.42 | 0% | 86% | 0% | 29% | ✔ |
| up | 10,000 | 10,000 | 1.01 | 5.15 | 0% | 95% | 0% | 33% | ✔ |
| up | 12,000 | 11,999 | 7.08 | 12.36 | 0.01% | 100% | 0% | 34% | ✔ |
| up | 14,000 | 12,357 | 100.25 | 112.15 | 11.74% | 106% | 0% | 38% | ✘ dropped |
| refine | 13,000 | 12,372 | 99.41 | 109.37 | 4.83% | 106% | 0% | 37% | ✘ dropped |
| refine | 12,500 | 12,442 | 27.37 | 69.51 | 0.46% | 99% | 0% | 36% | ✔ |
| confirm | 12,500 | 12,472 | 33.34 | 50.05 | 0.22% | 100% | 0% | 37% | ✔ |

**Safe limit 12,500 req/s, breaking point 13,000.** The 8,000 step was run twice: the charger briefly switched to
battery during the first try, so that try was thrown away (log line "POWER CHANGED"). Cache hit ratio ≥ 99.8%.

**T05 — Browse, cache off**

| Step | Rate | req/s | read p95 | read p99 | dropped | API CPU | Postgres CPU | pool wait | |
|---|---|---|---|---|---|---|---|---|---|
| up | 1,000 | 1,000 | 3.13 | 3.58 | 0% | 29% | 89% | 0 | ✔ |
| up | 2,000 | 2,000 | 1.61 | 1.73 | 0% | 33% | 89% | 0 | ✔ |
| up | 4,000 | 4,000 | 1.13 | 1.63 | 0% | 64% | 99% | 0 | ✔ |
| up | 6,000 | 5,972 | 5.75 | 52.78 | 0.47% | 86% | 221% | 401 | ✔ |
| up | 8,000 | 6,666 | 206.04 | 246.54 | 16.67% | 123% | 304% | 989 | ✘ p95, dropped |
| refine | 7,000 | 7,000 | 8.75 | 13.18 | 0% | 95% | 318% | 45 | ✔ |
| refine | 7,500 | 6,638 | 210.78 | 246.89 | 11.50% | 123% | 302% | 990 | ✘ p95, dropped |
| confirm | 7,000 | 6,702 | 204.54 | 228.35 | 4.26% | 115% | 304% | 989 | ✘ p95, dropped |
| refine | 6,500 | 6,500 | 4.47 | 8.86 | 0% | 91% | 290% | 69 | ✔ |
| confirm | 6,500 | 6,499 | 5.17 | 9.78 | 0.01% | 91% | 290% | 18 | ✔ |

**Safe limit 6,500 req/s, breaking point 7,000.** 7,000 passed once and failed its confirm run, so it counts as a
fail (the rule in §6 Part 3): it is right at the edge.

**T06 — Mixed, cache on** (rate = actions/s; "409" = share of hold attempts answered "seat taken" or "you already
hold seats here", both correct answers)

| Step | Rate | req/s | read p95 | hold p95 | dropped | API CPU | event loop p99 max | pool wait | 409 | |
|---|---|---|---|---|---|---|---|---|---|---|
| up | 500 | 550 | 2.25 | 11.63 | 0% | 32% | 1.4 | 0 | 0% | ✔ |
| up | 1,000 | 1,100 | 0.94 | 6.61 | 0% | 32% | 0.7 | 0 | 0% | ✔ |
| up | 2,000 | 2,200 | 0.52 | 4.45 | 0% | 44% | 0.4 | 0 | 0% | ✔ |
| up | 3,000 | 3,299 | 0.55 | 3.69 | 0% | 62% | 0.2 | 0 | 0.4% | ✔ |
| up | 4,000 | 4,379 | 0.52 | 5.41 | 0% | 74% | 0.4 | 18 | 5.1% | ✔ |
| up | 5,000 | 5,457 | 0.68 | 8.04 | 0% | 85% | 0.5 | 0 | 8.5% | ✔ |
| up | 6,000 | 6,515 | 1.05 | 14.19 | 0% | 94% | 0.6 | 7 | 14.2% | ✔ |
| up | 7,000 | 7,526 | 2.28 | 26.71 | 0.01% | 98% | 1.2 | 33 | 24.7% | ✔ |
| up | 8,000 | 8,474 | 6.97 | 46.82 | 0.01% | 100% | 2.4 | 43 | 40.6% | ✔ |
| up | 9,000 | 9,243 | 47.32 | 229.77 | 0.25% | 105% | 18.3 | 212 | 70.3% | ✔ |
| up | 10,000 | 9,926 | 127.99 | 389.95 | 2.35% | 106% | 31.1 | 241 | 79.6% | ✘ dropped |
| refine | 9,500 | 9,611 | 96.82 | 315.16 | 0.93% | 105% | 32.3 | 241 | 77.5% | ✔ |
| refine | 9,750 | 9,769 | 112.06 | 350.08 | 1.63% | 105% | 31.2 | 241 | 79.1% | ✘ dropped |
| confirm | 9,500 | 9,580 | 85.91 | 306.24 | 1.40% | 105% | 22.2 | 241 | 76.0% | ✘ dropped |
| refine | 9,250 | 9,300 | 79.13 | 281.37 | 1.78% | 104% | 67.5 | 241 | 75.6% | ✘ dropped |
| confirm | 9,000 | 9,201 | 74.61 | 293.74 | 0.54% | 105% | 23.3 | 240 | 71.2% | ✔ |

**Safe limit 9,000 actions/s (9,201 req/s), breaking point 9,250.** SQL 0/0/0. The 409 share rises with load because
all bookings go to **one 120-seat show**: as answers slow down, each won seat stays held a little longer before
its release, so more attempts find it taken. That is correct behaviour, not an error.

**T07 — Mixed, cache off**

| Step | Rate | req/s | read p95 | hold p95 | dropped | API CPU | Postgres CPU | pool wait | 409 | |
|---|---|---|---|---|---|---|---|---|---|---|
| up | 500 | 550 | 3.27 | 10.33 | 0% | 33% | 76% | 0 | 0% | ✔ |
| up | 1,000 | 1,100 | 1.70 | 5.23 | 0% | 31% | 76% | 0 | 0% | ✔ |
| up | 2,000 | 2,200 | 1.45 | 4.87 | 0% | 49% | 135% | 0 | 0.2% | ✔ |
| up | 3,000 | 3,287 | 1.88 | 8.65 | 0% | 65% | 261% | 0 | 4.3% | ✔ |
| up | 4,000 | 4,311 | 22.04 | 61.39 | 0.15% | 81% | 358% | 199 | 20.4% | ✔ |
| up | 5,000 | 4,606 | 357.23 | 686.43 | 9.55% | 110% | 328% | 1,239 | 80.7% | ✘ p95 read + hold, dropped |
| refine | 4,500 | 4,738 | 56.24 | 139.28 | 0.25% | 88% | 360% | 395 | 44.5% | ✔ |
| refine | 4,750 | 4,902 | 200.28 | 364.71 | 0.58% | 96% | 342% | 1,018 | 61.8% | ✘ read p95 |
| confirm | 4,500 | 4,683 | 173.15 | 418.97 | 0.79% | 91% | 351% | 1,124 | 50.9% | ✔ |

**Safe limit 4,500 actions/s (4,683 req/s), breaking point 4,750.** SQL 0/0/0. Note the confirm run at 4,500 was
much slower than the first run at 4,500 (read p95 173 vs 56 ms) but still inside the targets: near the limit,
results vary between runs.

### T08 — Browse at one fixed rate, cache on vs off · `raw/T08/`
**Inside:** the database is rebuilt, the API started with cache on, k6 sends exactly **3,250 req/s** (50% of
T05's safe limit) for 15 s + **120 s measured**; then everything is repeated with cache off. Same rate, so only
the speed and the resource use differ.

| | read p50 | p95 | p99 | API CPU | Postgres CPU | Redis CPU | cache hits |
|---|---|---|---|---|---|---|---|
| cache on | 0.28 | **0.34** | 0.42 | 42% | 0% | 27% | 99.95% |
| cache off | 0.62 | **1.36** | 1.60 | 53% | 100% | 17% | — |

Both: 3,250.0 req/s, 0 errors, 0 dropped. **Pass.** The cache made reads ~4× faster at p95 and took Postgres from a
full core to nothing.

### T09 — Mixed at one fixed rate, cache on vs off · `raw/T09/`
**Inside:** as T08, with the mixed load at **2,250 actions/s** (50% of T07's safe limit), SQL check after each run.

| | req/s | read p95 | read p99 | hold p95 | hold p99 | Postgres CPU | pool wait max | cache hits |
|---|---|---|---|---|---|---|---|---|
| cache on | 2,475 | **0.52** | 0.90 | 3.59 | 4.77 | 67% | 0 | 98.3% |
| cache off | 2,471 | **1.29** | 21.94 | 3.65 | 49.01 | 119% | 93 | — |

Both: 0 errors, dropped 0% / 0.12%, SQL 0/0/0 twice. **Pass.** Holds are equally fast in both (p95 3.6 ms): a hold
**always** goes to Postgres (cache is only for reads, by design). Without the cache, reads queue for database
connections, which shows in the p99 (0.9 → 21.9 ms).

### T10 — Little's Law check · `raw/T10/`
**Inside:** 1,000 VUs each send one browse request, **wait 5 s**, and repeat (closed model, like real people).
After a 30 s ramp-up, 180 s are measured. Little's Law predicts: throughput = users ÷ (response time + think time).

| VUs | pause | avg response | predicted | measured | difference |
|---|---|---|---|---|---|
| 1,000 | 5 s | 2.114 ms | 199.92 req/s | **199.89 req/s** | **−0.01%** |

35,981 requests, 0 errors. **Pass (target ±5%).** This is what makes the real-user estimates in §8 trustworthy as a
method (the 5 s pace itself is still an assumption).

### T11 — Soak: 30 minutes of mixed load, cache on · `raw/T11/`
**Inside:** one k6 run at **4,500 actions/s** (50% of T06's safe limit) for 15 s + **30 min measured**; the result
is cut into six 5-minute windows. Checks: every window meets the targets, p95 does not keep rising, memory does not
keep growing, SQL check at the end.

| Window (min) | requests | read p95 | read p99 | hold p95 | hold p99 | errors |
|---|---|---|---|---|---|---|
| 0–5 | 1,476,501 | 0.57 | 1.32 | 5.67 | 9.80 | 0 |
| 5–10 | 1,475,926 | 0.57 | 1.18 | 6.09 | 11.07 | 0 |
| 10–15 | 1,472,139 | 0.77 | 4.34 | 10.16 | 88.34 | 0 |
| 15–20 | 1,474,179 | 0.82 | 2.24 | 9.74 | 26.25 | 0 |
| 20–25 | 1,451,299 | 6.14 | 90.79 | 83.06 | 591.31 | 0 |
| 25–30 | 1,469,803 | 2.39 | 13.27 | 25.34 | 110.64 | 0 |

Total: **8,819,847 requests at 4,900 req/s, 0 errors**, dropped 0.18%, 807,482 hold attempts (734,576 won, 9.0%
answered 409), SQL **0/0/0**. API memory (RSS) peak per 5 minutes stayed between 194 and 244 MB with no upward trend
(heap rose to ~205 MB and fell back to ~85 MB: garbage collection). **Pass.**
**Honest note:** from about minute 11, short slowdowns appear: requests waited for a database connection (pool wait
up to 241) and the event loop stalled briefly (p99 up to 91 ms at minute 21). The worst window (20–25) still had
hold p95 83 ms against a 500 ms target, and the next window was better again. By the end the tables had grown from 0
to **740,943 bookings and 814,230 idempotency keys**; the likely cause is the database working harder as they grew
(bigger indexes, background writes; Postgres logged a checkpoint every 2–3 minutes). **This cause is not proven.**
A longer soak would show whether it settles or keeps getting worse.

### T12 — Race, Docker (3 servers behind Nginx) · `raw/T12/`
**Inside:** same as T02, but requests go to Nginx on :8080, which spreads them over api1–api3. The three servers
share nothing in memory, only Postgres and Redis.
**Result:** 5 holds won, **0 unexpected answers**, 0 failed of 607, hold p95 271 ms, SQL **0/0/0**. **Pass.** The
database alone decides the winner, so it does not matter which server a request lands on.

### T13 — Same request 50 times, Docker · `raw/T13/`
**Inside:** same as T03, the 50 copies spread over 3 servers.
**Result:** 5 × 201 (1 created + 4 replays of the stored answer, all the **same booking id**), 45 × 409 in progress;
database: **1 booking, 1 key row**; SQL 0/0/0. **Pass.** The key lives in Postgres, so all servers see it.

### T14 — Browse capacity, cache on, Docker · `raw/T14/`
**Inside:** as T04, through Nginx to 3 servers. Container CPU from `docker stats` (100% = one core).

| Step | Rate | req/s | read p95 | read p99 | dropped | each API | Nginx | k6 | laptop busy | |
|---|---|---|---|---|---|---|---|---|---|---|
| up | 1,000 | 1,000 | 1.38 | 3.07 | 0% | 15% | 6% | 25% | 31% | ✔ |
| up | 2,000 | 2,000 | 2.06 | 5.29 | 0.01% | 31% | 15% | 31% | 44% | ✔ |
| up | 4,000 | 3,997 | 11.58 | 37.46 | 0.07% | 68% | 42% | 69% | 78% | ✔ |
| up | 6,000 | 4,285 | 342.90 | 3,924.62 | 28.58% | 110–116% | 70% | 93% | 96% | ✘ p95, dropped, 0.11% errors |
| refine | 5,000 | 4,870 | 126.94 | 372.83 | 2.60% | 97–99% | 61% | 86% | 90% | ✘ dropped |
| refine | 4,500 | 4,314 | 223.82 | 1,486.73 | 4.14% | 105–106% | 64% | 88% | 93% | ✘ p95, dropped |
| confirm | 4,000 | 3,985 | 54.63 | 113.33 | 0.39% | 80–81% | 51% | 76% | 84% | ✔ |

**Safe limit 4,000 req/s, breaking point 4,500.** Postgres stayed at 2–10% (cache hits ≥ 99.6%). The errors at
6,000 (277 requests, 0.11%) were answers that took over 10 s, in a step that had already failed.

### T15 — Mixed capacity, cache on, Docker · `raw/T15/`

| Step | Rate | req/s | read p95 | hold p95 | dropped | each API | Postgres | laptop busy | 409 | |
|---|---|---|---|---|---|---|---|---|---|---|
| up | 500 | 550 | 1.77 | 7.67 | 0% | 14% | 26% | 26% | 0% | ✔ |
| up | 1,000 | 1,100 | 2.04 | 8.71 | 0% | 24% | 50% | 37% | 0.2% | ✔ |
| up | 2,000 | 2,181 | 12.85 | 52.15 | 0.12% | 57–58% | 131% | 74% | 8.1% | ✔ |
| up | 3,000 | 2,335 | 1,738.24 | 5,851.62 | 22.86% | 107–112% | 99% | 97% | 80.8% | ✘ p95, dropped |
| refine | 2,500 | 2,670 | 61.63 | 284.35 | 0.39% | 82–83% | 194% | 91% | 27.6% | ✔ |
| refine | 2,750 | 2,471 | 974.69 | 6,330.22 | 11.44% | 105–112% | 119% | 96% | 76.4% | ✘ p95, dropped, 40 timeouts |
| confirm | 2,500 | 2,520 | 309.19 | 1,799.12 | 4.28% | 91–93% | 181% | 94% | 42.8% | ✘ p95, dropped, 1 timeout |
| refine | 2,250 | 2,405 | 60.15 | 219.75 | 0.26% | 85–86% | 195% | 90% | 28.3% | ✔ |
| confirm | 2,250 | 2,399 | 65.99 | 253.02 | 0.31% | 85–90% | 203% | 93% | 30.4% | ✔ |

**Safe limit 2,250 actions/s (2,399 req/s), breaking point 2,500** (2,500 passed once, failed its confirm). SQL
0/0/0. The "unexpected hold answers" appeared only in steps that had already failed on p95 and dropped: at 2,750,
40 of them, matching the k6 request **timeouts** (no answer within 10 s) in that step's `k6.log`; in the 2,500 confirm
run, 1 answer that was neither 201 nor 409 (its status was not recorded; behind Nginx, most likely a 502/504
gateway error). None was a wrong booking: SQL 0/0/0.

### T16 — Failover, Docker · `raw/T16/`
**Inside:** k6 sends browse requests at **2,000 req/s** (50% of T14's safe limit) for 180 s measured. At 60 s the
runner stops the api2 container (`docker compose stop api2`, done at 60.3 s); at 90 s it starts it again (done at
90.8 s). Results are cut into 10-second windows; Nginx's error log is saved.
**Result:** **0 failed of 359,931 requests.** Read p95 per 10 s stayed between 2.2 and 5.1 ms for the whole run.
Nginx logged **58 upstream errors** while api2 was down: 15 "connection refused" and 43 "connect timed out" (2 s,
`proxy_connect_timeout`). Each time, Nginx **retried the request on another server** (`proxy_next_upstream`, up to 2
tries), so the client still got a good answer, at worst after ~2 s: the max response in the windows 60–90 s is
2.0 s; outside them it is ≤ 54 ms. Nginx marks a server failed after 3 errors for 10 s (`max_fails=3
fail_timeout=10s`), then tries it again, which is why a few requests per 10 s paid the 2 s wait. **Pass.**

---

## 8. Capacity: breaking points, safe limits, bottlenecks, real-user estimates

| Test | Safe limit | Breaking point | Gap | Bottleneck (at the failing steps) |
|---|---|---|---|---|
| T04 browse, cache on, 1 server | **12,500 req/s** | 13,000 | 500 | **API CPU**: ~100–106% (one core for JavaScript); event loop p99 up to 39 ms; Postgres 0%; laptop only ~37% busy |
| T05 browse, cache off, 1 server | **6,500 req/s** | 7,000 | 500 | **Database**: Postgres ~300% CPU; up to 990 requests waiting for one of 10 pool connections; event loop p99 only 4–25 ms |
| T06 mixed, cache on, 1 server | **9,000 actions/s** (9,201 req/s) | 9,250 | 250 | **API CPU** ~105% plus holds waiting for DB connections (pool wait 241); laptop ~55–62% busy |
| T07 mixed, cache off, 1 server | **4,500 actions/s** (4,683 req/s) | 4,750 | 250 | **Database**: Postgres ~330–360% CPU, 1,000+ requests waiting for a pool connection |
| T14 browse, cache on, Docker 3 servers | **4,000 req/s** | 4,500 | 500 | **Whole laptop CPU**: 90–96% busy; each API ~100%, Nginx ~65%, k6 ~88%; Postgres ≤ 10% |
| T15 mixed, cache on, Docker 3 servers | **2,250 actions/s** (2,399 req/s) | 2,500 | 250 | **Whole laptop CPU**: 94–97% busy; APIs ~90–110%, Postgres ~100–180% |

(API CPU above 100% is possible: Node runs JavaScript on one thread, but garbage collection and the database
driver's I/O use extra threads.)

**Real-user estimates (estimates, not measurements).** If one person sends one request every 5 s, the number of
people a rate can serve is: requests/s × (average response time + 5 s) (Little's Law, confirmed by T10 to 0.01%).
Using the measured req/s and average response time of each **confirmed safe-limit run**:

| Setup | req/s at safe limit | avg response | **≈ people** |
|---|---|---|---|
| Browse, cache on, 1 server | 12,472 | 7.65 ms | **≈ 62,000** |
| Browse, cache off, 1 server | 6,499 | 1.83 ms | ≈ 32,500 |
| Mixed, cache on, 1 server | 9,201 | 28.8 ms | **≈ 46,000** |
| Mixed, cache off, 1 server | 4,683 | 52.4 ms | ≈ 23,700 |
| Browse, cache on, Docker 3 servers | 3,985 | 10.9 ms | ≈ 20,000 |
| Mixed, cache on, Docker 3 servers | 2,399 | 23.4 ms | ≈ 12,000 |

Real people are slower than one request every 5 s on most pages, and faster in a rush (a popular show opening);
the estimate moves in proportion to that assumption.

---

## 9. Comparisons

**Cache on vs off (one server).**

| | Cache on | Cache off | Ratio |
|---|---|---|---|
| Browse safe limit | 12,500 req/s | 6,500 req/s | **1.9×** |
| Mixed safe limit | 9,000 actions/s | 4,500 actions/s | **2.0×** |
| Browse at 3,250 req/s: read p95 | 0.34 ms | 1.36 ms | 4× faster |
| Browse at 3,250 req/s: Postgres CPU | 0% | 100% | — |
| Mixed at 2,250 actions/s: hold p95 | 3.59 ms | 3.65 ms | same (holds never use the cache) |

The cache moves the bottleneck from the database to the API's own CPU.

**One server vs 3 servers in Docker (same laptop).** Browse 12,500 → 4,000 req/s; mixed 9,000 → 2,250 actions/s.
Expected (§6 Part 7): the 3 servers do not get more hardware; they share the same 8 cores with Nginx, Postgres,
Redis, k6 and Docker's VM, and every request takes an extra hop through Nginx. At the safe limits the laptop was
84–93% busy in Docker vs 37–62% with one server. What Docker **does** prove: correctness across servers (T12, T13: same
results as one server) and **failover** (T16: 0 failed requests). On real servers, each API would have its own CPU.

**Browse vs mixed (one server, cache on).** 12,500 req/s vs 9,201 req/s: booking requests are much heavier than
reads (a hold is a database transaction with row locks; a cached read is a Redis lookup).

---

## 10. Correctness proof

- **Jest:** 63/63 (T01).
- **SQL check** (`loadtest/check-double-bookings.sql`) after every test that held seats, against the database
  itself: (1) seats in more than one active booking, (2) active bookings missing any of their seats, (3) seats
  marked HELD/BOOKED with no active booking. **All 10 checks: 0 / 0 / 0.**

| Test | Hold requests checked | double / partial / orphan |
|---|---|---|
| T02 race, 1 server | 300 at the same instant | 0 / 0 / 0 |
| T03 duplicate, 1 server | 50 copies | 0 / 0 / 0 |
| T06 mixed capacity, cache on | all 16 steps | 0 / 0 / 0 |
| T07 mixed capacity, cache off | all 9 steps | 0 / 0 / 0 |
| T09 cache on / cache off | 2 runs | 0 / 0 / 0 (both) |
| T11 soak, 30 min | 807,482 | 0 / 0 / 0 |
| T12 race, 3 servers | 300 at the same instant | 0 / 0 / 0 |
| T13 duplicate, 3 servers | 50 copies | 0 / 0 / 0 |
| T15 mixed capacity, 3 servers | all 9 steps | 0 / 0 / 0 |

About **1.7 million hold requests** in total across the mixed-load runs (sum of `hold_requests` in every
`result.json`), plus the race and duplicate tests.
- **Exactly one winner:** T02/T12: 1 winner for the single seat, 1 for the 3-seat set (all 3 seats), 3 pairs.
- **Idempotency:** T03/T13: 1 booking and 1 key row for 50 identical requests.
- **No errors under load** in any step that passed (every error and timeout was in a step that had already failed).

---

## 11. Limits of this testing

- **One laptop runs everything**, including k6 (k6 used up to ~1.25 cores). On real hardware the load generator is
  on separate machines, and each API has its own CPU. The Docker numbers in particular are a laptop limit.
- **No real network:** everything is on localhost, so response times leave out internet latency.
- **Laptop ≠ server:** an M2 MacBook Air with 8 GB RAM; Docker on macOS runs inside a VM (extra overhead).
- **Real-user numbers are estimates** that depend on the assumed pace of one request per 5 s.
- **The mixed load is a model:** all bookings go to one 120-seat show and are released at once. There are no
  payments in the load tests (Razorpay test mode is not meant for load), so `confirmBooking` under load is covered
  by Jest, not k6.
- **Near the limit, results vary between runs:** 7,000 req/s (T05) and 2,500 actions/s (T15) each passed once and
  failed once. A safe limit here means "passed twice", not "always passes".
- **The soak test lasted 30 minutes.** It showed slowdowns from about minute 11 that were not proven to settle
  (T11 note). Rate limits were raised for the tests (they would otherwise block one IP), and no stress or spike test
  was run (decided 2026-12-13).
- Cache off was not tested on Docker.

---

## 12. How to repeat it

Needs: Homebrew Postgres 16 and Redis running, Docker Desktop, k6, the laptop on the charger and not in use,
`/usr/local/bin` on PATH (Docker CLI). From the repo root:
```bash
python3 -I loadtest/tools/ladder_selftest.py        # checks the step-up/refine logic first ("ALL OK")
for t in T01 T02 T03 T04 T05 T06 T07; do python3 -I loadtest/tools/stage5.py $t || break; done
python3 -I loadtest/tools/stage5.py T08 --rate 3250   # 50% of T05's safe limit
python3 -I loadtest/tools/stage5.py T09 --rate 2250   # 50% of T07's safe limit (actions/s)
python3 -I loadtest/tools/stage5.py T10
python3 -I loadtest/tools/stage5.py T11 --rate 4500   # 50% of T06's safe limit, 30 min
for t in T12 T13 T14 T15; do python3 -I loadtest/tools/stage5.py $t || break; done
python3 -I loadtest/tools/stage5.py T16 --rate 2000   # 50% of T14's safe limit
```
Each test writes `loadtest/stage5-<date>/raw/<T>/`; the runner rebuilds the test database itself
(`ticketing_load` locally, `movigo_load` in Docker). Afterwards: `docker compose up -d --force-recreate api1 api2
api3 nginx` restores the normal Docker settings. Leftover rate-limit counters in Docker's Redis (`rl:*` keys)
make the API answer 429 for up to 15 minutes; delete them or wait.

---

## 13. Traceability (number → file)

| Numbers | File(s) under `raw/` |
|---|---|
| Machine, versions, power and processes at the start | `ENVIRONMENT.txt` |
| Order and time of every run and step, power-change retries | `session-1-T01-T07.log`, `session-2-T08-T11.log`, `session-3-T12-T15.log`, `session-4-T16.log` |
| Jest result | `T01/test.json`, `T01/jest.txt` |
| Race / duplicate results | `T02`, `T03`, `T12`, `T13`: `test.json`, `k6.log` |
| Safe limits, breaking points, gaps, confirm runs | `T04`–`T07`, `T14`, `T15`: `capacity.json` |
| Every step's req/s, p50/p95/p99, errors, dropped, VUs, 409 counts | `<T>/<step>/result.json` (from `summary.json`) |
| API CPU, event loop, pool wait, memory, cache hits | `<run>/api-metrics.jsonl` → `resources_api` in `result.json` |
| Process CPU (k6, Postgres, Redis, API), laptop busy % | `<run>/top.txt` → `resources_top` |
| Container CPU/memory (Docker) | `<run>/docker-stats.txt` → `resources_docker` |
| Postgres connections | `<run>/pg.csv` |
| Power source per 2 s | `<run>/power.csv` → `power` in `result.json` |
| Fresh database row counts | `<T>/db-reset.txt`; T11 `rows_before` / `rows_after` in `test.json` |
| SQL proof | `<T>/sql-proof.txt` (T09: `cache-on/`, `cache-off/`) |
| Fixed-rate comparisons | `T08/cache-on/run/result.json` and `T08/cache-off/run/result.json`, same for `T09` |
| Little's Law | `T10/test.json`, `T10/summary.json` |
| Soak windows and memory | `T11/test.json` (`windows`), `T11/run/api-metrics.jsonl` |
| Failover timeline, Nginx errors | `T16/test.json`, `T16/nginx-errors.txt` |
| Real-user estimates | computed from the confirm-run `result.json` of each safe limit (req/s, weighted avg response) |
