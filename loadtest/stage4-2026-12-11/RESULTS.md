# Load test results (Stage 4 runs, 2026-12-11)

> **OLD SESSION, kept as a record.** Every test here is being re-run in Stage 5 (one session, one setup, with
> resource measurements and real capacity tests); see `loadtest/stage5-2026-12-14/REPORT.md`. Quote Stage 5
> numbers, not these, once Stage 5 is done.

How to run: [../README.md](../README.md). What each test means: `docs/concepts.md` §43.

**Machine:** MacBook Air, Apple M2 (8 cores), 8 GB RAM. k6, Postgres, Redis and the API all ran on
the **same laptop**, competing for CPU. Rate limits were raised for these runs only (otherwise every
virtual user, all from one IP, would be blocked after 300 requests).

## Read this first: what these runs are, and what they are NOT (corrected 2026-12-13)
Every number below was re-checked against the saved raw output of these runs (k6 summaries, the SQL proof
queries, Nginx and server logs, `docker info`). What was wrong before was the **labels and conclusions**,
not the numbers:

- **None of these runs is a stress test or a capacity test.** Each run went to **one set number** of
  virtual users (VUs) (the browse runs after a 10 s ramp-up) and stayed there. A stress/capacity test keeps
  raising the load step by step until a target fails (errors, p95 too high), and the safe limit is set below
  that point. **That was never done.** So no number here is the maximum the app can handle.
- The "100 users, no pauses" rows (earlier wrongly called "stress") are a **heavy fixed load**: 100 VUs,
  each sending its next request the moment the last answer arrived. We do **not** know if the server was
  full: CPU, database and event-loop usage were **not measured**, and k6 itself used the same CPU.
- **Requests** and **requests/s** are k6's totals/averages over the **whole run**: the few setup requests,
  the 10 s ramp-up and 5 s ramp-down (fewer VUs then) are included. p95/p99 also cover the whole run.
- **No "real users" figure is claimed.** Converting VUs to real users (Little's Law) needs a measured
  capacity first; that is for the next testing stage. Earlier "≈ 60,000 real users" claims were removed.
- **What these runs DO show:** correctness under concurrency (race, mixed → 0 double bookings, proven
  with SQL), **cache on vs off at the same load** (a fair relative comparison), failover with 0 failed
  requests, and the latency/throughput observed at the loads applied.

---

## Run 1 — one API server, no Nginx (baseline), 2026-12-11
Local server on port 3100, separate database `ticketing_load`, Redis database 2.

### Race test (correctness) — `race.js`, 300 users, one hold each, all at once
| What | Result |
|---|---|
| Groups | 100 × same single seat · 100 × same set of 3 · 100 × random overlapping pairs (6-seat pool, random click order) |
| Winners | **5**: 1 (single seat) + 1 (all 3 of the set) + 3 pairs (a 6-seat pool allows at most 3 non-overlapping pairs). Every other user got 409 "taken" |
| Unexpected responses (not 201/409) | **0** |
| Deadlocks / 5xx | **0** |
| Hold latency | p95 **122 ms** (300 holds contending for the same rows) |
| **SQL proof** (`check-double-bookings.sql`) | **0** double-booked seats · **0** partial bookings · **0** orphan seats |

### Browse test — `browse.js` (fixed load, cache on vs off)
Each run: ramp up 10 s → steady (30 s or 20 s) → ramp down 5 s. Requests/s = average over the whole run.
| Load (fixed) | Cache | Requests | Requests/s (avg) | Seat map p95 | Seat map p99 | Errors |
|---|---|---|---|---|---|---|
| 200 VUs, short pauses (0.25–0.75 s), 30 s steady | off | 59,630 | 1,306 | 2.42 ms | 3.33 ms | 0% |
| 200 VUs, short pauses (0.25–0.75 s), 30 s steady | **on** | 60,106 | 1,318 | **0.80 ms** | 1.08 ms | 0% |
| 100 VUs, **no pauses** (heavy fixed load, NOT a stress test), 20 s steady | off | 299,158 | 8,543 | 19.4 ms | 20.9 ms | 0% |
| 100 VUs, **no pauses** (heavy fixed load, NOT a stress test), 20 s steady | **on** | 439,522 | **12,551** | **12.6 ms** | 13.7 ms | 0% |

How to read it:
- **With pauses**, requests/s is set by the users' pace (almost the same: 1,306 vs 1,318), so only latency differs:
  seat-map p95 **0.80 ms vs 2.42 ms** (cache ~3× faster).
- **With no pauses**, each VU waits only for answers, so faster answers = more requests. At the **same**
  100-VU load, the cache got **47% more requests through** (12,551 vs 8,543 per second) with lower p95.
  This is a valid **relative** comparison. It is **not** the server's maximum (see "Read this first").

### Mixed test — `mixed.js`, 300 VUs (270 browsing, 30 booking + releasing), 30 s, one show, cache on only
Fixed, paced load (browsers pause 0.25–0.75 s; bookers pause too). Not pushed to any limit; no cache-off run.
| What | Result |
|---|---|
| Requests | 52,210 (1,607/s average), **0** failed, **0** unexpected |
| Seat map p95 / p99 | 2.16 ms / 5.85 ms (cache cleared on every hold/release via NOTIFY, rebuilt on the next read) |
| Hold p95 / p99 | 11.1 ms / 89.9 ms |
| **SQL proof** | **0 / 0 / 0** |

---

## Run 2 — Docker: Nginx + 3 API servers + Postgres + Redis, 2026-12-11
`docker compose up --build -d` with raised limits, all requests to http://localhost:8080 (Nginx).
Docker Desktop VM: 8 CPUs, 4 GB RAM, on the same laptop as k6. Fresh `marquee` database from the setup container.

**Round robin check:** 30 requests to `/api/movies`; counting `/api/movies` lines in each server's log gave
api1 10, api2 11, api3 10 (31: the logs also held one `/api/movies` request from before the check).

### Race test — `race.js`, 300 users, holds spread over 3 servers
| What | Result |
|---|---|
| Winners | **5** (same as one server: 1 single + 1 set of 3 + 3 pairs) |
| Unexpected responses / failed requests | **0** / **0** of 607 |
| Hold latency | p95 **316 ms** (one server: 122 ms; extra Nginx hop + Docker VM, all 300 at once) |
| **SQL proof** | **0** double-booked · **0** partial · **0** orphan |

The point of this run: three separate Node processes (separate memory) raced for the same rows and
still exactly one winner per seat. The lock lives in Postgres, not in any server.

### Browse test — `browse.js` (fixed load, cache on vs off, 3 servers)
Same shape as Run 1: ramp up 10 s → steady → ramp down 5 s; requests/s = average over the whole run.
| Load (fixed) | Cache | Requests | Requests/s (avg) | Seat map p95 | Seat map p99 | Errors |
|---|---|---|---|---|---|---|
| 200 VUs, short pauses (0.25–0.75 s), 30 s steady | off | 59,594 | 1,308 | 4.48 ms | 12.6 ms | 0% |
| 200 VUs, short pauses (0.25–0.75 s), 30 s steady | **on** | 60,102 | 1,319 | **2.03 ms** | 4.41 ms | 0% |
| 100 VUs, **no pauses** (heavy fixed load, NOT a stress test), 20 s steady | off | 143,790 | 4,104 | 74.2 ms | 102 ms | 0% |
| 100 VUs, **no pauses** (heavy fixed load, NOT a stress test), 20 s steady | **on** | 202,890 | **5,793** (+41% at the same load) | **41.2 ms** | 54.0 ms | 0% |

### Mixed test — `mixed.js`, 300 VUs (270 browsing, 30 booking), 30 s, cache on only (fixed, paced load)
| What | Result |
|---|---|
| Requests | 50,982 (1,584/s average), **0** failed, **0** unexpected |
| Seat map p95 / p99 | 5.8 ms / 32.7 ms |
| Hold p95 / p99 | 27.5 ms / 196 ms |
| **SQL proof** | **0 / 0 / 0** |

### Failover — `browse.js` 200 VUs with short pauses, 45 s steady; api2 stopped mid-run, then started again
`docker compose stop api2` was issued ~12 s after k6 was launched (around the end of the 10 s ramp-up), at 23:22:02 IST
(stopped by 23:22:05); `docker compose start api2` finished at 23:22:21. So api2 was down for about 16–19 s.
| What | Result |
|---|---|
| Requests | **83,310 in total** over the whole run (≈ 60 s with ramps; average 1,377/s). This is a **total, not a rate**. **0 failed** (0.00%) |
| Seat map p95 / p99 / max | 2.14 ms / 4.99 ms / 258 ms |
| What Nginx saw | 21 upstream errors the second api2 was stopped (connections cut), then 11 more while it was down: 3 at +3 s, 7 at +13 s, 1 at +16 s (timing consistent with Nginx re-trying a failed server after `fail_timeout` = 10 s) |
| Why users saw none | `proxy_next_upstream error timeout http_502 http_503` retried each on another server; `max_fails=3 fail_timeout=10s` then skipped api2 |
| After restart | Not measured separately. (By config, Nginx tries api2 again after `fail_timeout` and uses it once it answers. Earlier per-server request counts were removed: they came from a 2-minute log window that also held other traffic.) |

### Why 3 servers did NOT beat 1 server here (important, honest)
Same no-pause 100-VU load, cache on: one local server averaged 12,551 req/s; three in Docker averaged 5,793.
Neither is a maximum (see "Read this first"), but the gap is real and expected:
- All three, plus Postgres, Redis, Nginx and k6, share **one laptop's 8 cores**. Three copies on one
  machine just split the same CPU; adding copies only adds capacity when they run on **separate machines**.
- Docker Desktop on a Mac runs everything inside a Linux **VM** (4 GB here), with virtualised networking
  between k6 → Nginx → API → Postgres. Every request makes an extra hop through Nginx.
- What this run proves is the **architecture**: correctness across servers (race 0/0/0), shared cache
  (+41% still), round robin, and surviving a server dying (0 failed requests). Raw speed needs real hardware.

---

## Not measured yet (planned for the next testing stage)
- Capacity / breaking point (step-up load until targets fail), for browsing **and** mixed traffic.
- Mixed traffic with the cache **off**.
- Resource use during runs (CPU, memory, DB connections, event-loop lag) → which part is the bottleneck.
- A real-user estimate (Little's Law) based on a measured capacity.
