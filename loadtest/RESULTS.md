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
| 200 users, short pauses (0.25–0.75 s), 30 s | off | 59,630 | 1,306 | 2.42 ms | 0% |
| 200 users, short pauses (0.25–0.75 s), 30 s | **on** | 60,106 | 1,318 | **0.80 ms** | 0% |
| 100 users, **no pauses** (stress), 20 s | off | 299,158 | 8,543 | 19.4 ms | 0% |
| 100 users, **no pauses** (stress), 20 s | **on** | 439,522 | **12,551 (+47%)** | **12.6 ms** | 0% |

**Virtual users vs real users:** a real person clicks about once every 5 s (~0.2 requests/s). Our "short
pause" users made ~6.6 requests/s each (≈ 33 real users each); the no-pause stress users made ~125 requests/s
each (≈ 600 real users each). So 100 stress users ≈ 60,000 real browsing users *in theory* (one server,
cache on, reads only). The breaking point was not tested.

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

## Run 2 — Docker: Nginx + 3 API servers + Postgres + Redis, 2026-12-11
`docker compose up --build -d` with raised limits, all requests to http://localhost:8080 (Nginx).
Docker Desktop VM: 8 CPUs, 4 GB RAM, on the same laptop as k6. Fresh `marquee` database from the setup container.

**Round robin check:** 30 requests to `/api/movies` → api1 10, api2 11, api3 10.

### Race test — `race.js`, 300 users, holds spread over 3 servers
| What | Result |
|---|---|
| Winners | **5** (same as one server: 1 single + 1 set of 3 + 3 pairs) |
| Unexpected responses / failed requests | **0** / **0** of 607 |
| Hold latency | p95 **316 ms** (one server: 122 ms; extra Nginx hop + Docker VM, all 300 at once) |
| **SQL proof** | **0** double-booked · **0** partial · **0** orphan |

The point of this run: three separate Node processes (separate memory) raced for the same rows and
still exactly one winner per seat. The lock lives in Postgres, not in any server.

### Browse test — `browse.js` (cache on vs off, 3 servers)
| Mode | Cache | Requests | Requests/s | Seat map p95 | Errors |
|---|---|---|---|---|---|
| 200 users, short pauses (0.25–0.75 s), 30 s | off | 59,594 | 1,308 | 4.48 ms | 0% |
| 200 users, short pauses (0.25–0.75 s), 30 s | **on** | 60,102 | 1,319 | **2.03 ms** | 0% |
| 100 users, **no pauses** (stress), 20 s | off | 143,790 | 4,104 | 74.2 ms | 0% |
| 100 users, **no pauses** (stress), 20 s | **on** | 202,890 | **5,793 (+41%)** | **41.2 ms** | 0% |

### Mixed test — `mixed.js`, 300 users (270 browsing, 30 booking), 30 s
| What | Result |
|---|---|
| Requests | 50,982 (1,584/s), **0** failed, **0** unexpected |
| Seat map p95 / hold p95 | 5.8 ms / 27.5 ms |
| **SQL proof** | **0 / 0 / 0** |

### Failover — `browse.js` 200 users, 45 s; `docker compose stop api2` at ~12 s, `start api2` 16 s later
| What | Result |
|---|---|
| Requests | 83,310, **0 failed** (0.00%) |
| What Nginx saw | 21 upstream errors the moment api2 stopped (connections cut), 11 more while it restarted |
| Why users saw none | `proxy_next_upstream error timeout http_502 http_503` retried each on another server; `max_fails=3 fail_timeout=10s` then skipped api2 |
| After restart | api2 got traffic again with no config change (served 30k of the ~134k requests in the logs vs 48k/56k for api1/api3) |

### Why 3 servers did NOT beat 1 server here (important, honest)
Stress: one local server did 12,551 req/s; three in Docker did 5,793. Not a contradiction:
- All three, plus Postgres, Redis, Nginx and k6, share **one laptop's 8 cores**. Three copies on one
  machine just split the same CPU; adding copies only adds capacity when they run on **separate machines**.
- Docker Desktop on a Mac runs everything inside a Linux **VM** (4 GB here), with virtualised networking
  between k6 → Nginx → API → Postgres. Every request makes an extra hop through Nginx.
- What this run proves is the **architecture**: correctness across servers (race 0/0/0), shared cache
  (+41% still), round robin, and surviving a server dying (0 failed requests). Raw speed needs real hardware.
