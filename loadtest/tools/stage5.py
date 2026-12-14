#!/usr/bin/env python3
"""Stage 5 test runner (D-070). Runs ONE test from the plan (loadtest/stage5-2026-12-14/REPORT.md §6),
records resources, judges each run against the targets (§3) and saves everything under raw/<test-id>/.

    python3 loadtest/tools/stage5.py T04            # one test, real parameters
    python3 loadtest/tools/stage5.py T04 --smoke    # tiny load, output to the scratch folder (never used in the report)

Tests: T01 jest · T02 race (1 server) · T03 duplicate request (1 server) · T04–T07 capacity (1 server:
browse on/off, mixed on/off) · T08 fixed-rate browse on vs off · T09 fixed-rate mixed on vs off ·
T10 Little's Law check · T11 soak · T12 race (Docker) · T13 duplicate request (Docker) ·
T14 browse capacity (Docker) · T15 mixed capacity (Docker) · T16 failover (Docker).
T08, T09, T11, T16 need rates from earlier tests: --rate N (the plan says how to pick it).

What is recorded per run (folder raw/<test>/<run>/):
  k6.log, summary.json (k6), top.txt (CPU/memory of every process, 1 s), pg.csv (Postgres connections),
  api-metrics.jsonl (the API's own CPU / event-loop delay / DB pool / memory, 1 s), docker-stats.txt (Docker),
  result.json (the numbers used in the report, with pass/fail).
"""
import argparse, datetime as dt, json, os, re, shutil, signal, subprocess, sys, threading, time, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
LOADTEST = ROOT / "loadtest"
STAGE = LOADTEST / "stage5-2026-12-14"
SCRATCH = Path("/private/tmp/claude-501/s/176093143196/scratchpad/stage5-smoke")
PSQL = "/opt/homebrew/opt/postgresql@16/bin/psql"
REDIS_CLI = "redis-cli"
LOCAL = "http://localhost:3100"
DOCKER = "http://localhost:8080"
LOCAL_DB = "ticketing_load"
DOCKER_DB = "marquee_load"  # its own database inside the Docker Postgres; the demo database "marquee" is not touched
ENV_PATH = "/usr/local/bin:/Applications/Docker.app/Contents/Resources/bin:/opt/homebrew/bin:" + os.environ.get("PATH", "")

TARGET_READ_P95 = 200.0  # ms
TARGET_HOLD_P95 = 500.0  # ms
TARGET_ERR = 0.01
TARGET_DROPPED = 0.01
RAISED_LIMITS = {"RATE_LIMIT_API": "10000000", "RATE_LIMIT_AUTH": "10000000", "RATE_LIMIT_HOLDS": "10000000"}


def log(msg):
    print(f"[{dt.datetime.now().strftime('%H:%M:%S')}] {msg}", flush=True)


def run(cmd, **kw):
    env = {**os.environ, "PATH": ENV_PATH, **kw.pop("env", {})}
    return subprocess.run(cmd, cwd=kw.pop("cwd", ROOT), env=env, capture_output=True, text=True, **kw)


def http_ok(url, timeout=2):
    try:
        with urllib.request.urlopen(url, timeout=timeout) as r:
            return r.status == 200
    except Exception:
        return False


# ---------------------------------------------------------------- power (laptop on charger, Low Power Mode off)
class PowerChanged(Exception):
    pass


def power_now():
    b = run(["pmset", "-g", "batt"]).stdout
    src = "AC" if "AC Power" in b else ("Battery" if "Battery Power" in b else "unknown")
    lp = re.search(r"lowpowermode\s+(\d)", run(["pmset", "-g"]).stdout)
    return src, (lp.group(1) if lp else "?")


def require_ac(max_wait_s=1800):
    """Every run starts on the charger with Low Power Mode off; otherwise wait (and say so), then give up."""
    waited = 0
    while power_now() != ("AC", "0"):
        if waited == 0:
            log(f"  WAITING: power is {power_now()} — needs charger connected and Low Power Mode off")
        if waited >= max_wait_s:
            raise SystemExit("STOPPED: not on charger (or Low Power Mode on) for 30 min")
        time.sleep(5)
        waited += 5
    if waited:
        log(f"  power OK again after {waited} s; waiting 60 s more so the machine settles")
        time.sleep(60)


def power_ok(pw):
    return pw["sources"] == ["AC"] and pw["lowpowermode"] == ["0"]


# ---------------------------------------------------------------- systems under test
class LocalApi:
    """Setup A: one API process on :3100, its own database, Redis db 2."""

    def __init__(self, cache, outdir):
        self.cache, self.outdir, self.proc, self.logf = cache, outdir, None, None

    def start(self):
        env = {**os.environ, "PATH": ENV_PATH, **RAISED_LIMITS,
               "PORT": "3100", "NODE_ENV": "production",
               "DATABASE_URL": f"postgres://{os.environ['USER']}@localhost:5432/{LOCAL_DB}",
               "REDIS_URL": "redis://localhost:6379/2", "ENABLE_JOBS": "false", "LOG_LEVEL": "warn",
               "CACHE_ENABLED": "true" if self.cache else "false", "METRICS_LOG_MS": "1000", "TRUST_PROXY": "0"}
        self.logf = open(self.outdir / "api.log", "w")
        self.proc = subprocess.Popen(["node", "src/server.js"], cwd=ROOT / "backend", env=env, stdout=self.logf, stderr=subprocess.STDOUT)
        for _ in range(60):
            if http_ok(f"{LOCAL}/api/health"):
                log(f"local API up (pid {self.proc.pid}, cache {'on' if self.cache else 'off'})")
                return self
            if self.proc.poll() is not None:
                break
            time.sleep(0.5)
        raise SystemExit(f"local API did not start; see {self.outdir / 'api.log'}")

    def stop(self):
        if self.proc and self.proc.poll() is None:
            self.proc.send_signal(signal.SIGTERM)
            try:
                self.proc.wait(15)
            except subprocess.TimeoutExpired:
                self.proc.kill()
        if self.logf:
            self.logf.close()

    def metrics_lines(self):
        return (self.outdir / "api.log").read_text(errors="ignore").splitlines()

    def flush_cache(self):
        run([REDIS_CLI, "-n", "2", "FLUSHDB"])

    def reset_db(self):
        """Fresh database for every test: drop, create, migrate, seed (same seed as Docker). API must be stopped."""
        env = {**os.environ, "PATH": ENV_PATH, "NODE_ENV": "development",
               "DATABASE_URL": f"postgres://{os.environ['USER']}@localhost:5432/{LOCAL_DB}", "REDIS_URL": "redis://localhost:6379/2"}
        log_lines = []
        for cmd in (["/opt/homebrew/opt/postgresql@16/bin/dropdb", "--force", "--if-exists", LOCAL_DB],
                    ["/opt/homebrew/opt/postgresql@16/bin/createdb", LOCAL_DB],
                    ["node", "src/db/migrate.js", "up"], ["node", "src/db/seed.js"]):
            r = subprocess.run(cmd, cwd=ROOT / "backend", env=env, capture_output=True, text=True)
            log_lines.append(f"$ {' '.join(cmd)}\n{r.stdout}{r.stderr}")
            if r.returncode != 0:
                raise SystemExit(f"reset of {LOCAL_DB} failed at {cmd}: {r.stderr[-500:]}")
        run([REDIS_CLI, "-n", "2", "FLUSHDB"])
        self.outdir.mkdir(parents=True, exist_ok=True)
        (self.outdir / "db-reset.txt").write_text("\n".join(log_lines))
        log(f"  {LOCAL_DB} rebuilt fresh: {row_counts(self)}")

    def sql(self, query):
        return run([PSQL, LOCAL_DB, "-At", "-c", query]).stdout.strip()

    def sql_file(self, path):
        return run([PSQL, LOCAL_DB, "-f", str(path)]).stdout


class DockerStack:
    """Setup B: Nginx :8080 + api1–3 + Postgres + Redis (docker compose)."""

    def __init__(self, cache, outdir):
        self.cache, self.outdir = cache, outdir
        self.started_at = None

    def start(self, reset=True):
        env = {**RAISED_LIMITS, "LOG_LEVEL": "warn", "METRICS_LOG_MS": "1000", "CACHE_ENABLED": "true" if self.cache else "false",
               "APP_DB": DOCKER_DB}
        if reset:  # fresh test database: stop the APIs, drop + create it; the setup service migrates + seeds it on `up`
            self.outdir.mkdir(parents=True, exist_ok=True)
            steps = [run(["docker", "compose", "up", "-d", "postgres", "redis"]),
                     run(["docker", "compose", "stop", "nginx", "api1", "api2", "api3", "setup"])]
            for _ in range(60):
                if run(["docker", "compose", "exec", "-T", "postgres", "pg_isready", "-U", "marquee", "-d", "marquee"]).returncode == 0:
                    break
                time.sleep(1)
            for q in (f"DROP DATABASE IF EXISTS {DOCKER_DB} WITH (FORCE)", f"CREATE DATABASE {DOCKER_DB} OWNER marquee"):
                rr = run(["docker", "compose", "exec", "-T", "postgres", "psql", "-U", "marquee", "-d", "marquee", "-c", q])
                steps.append(rr)
                if rr.returncode != 0:
                    raise SystemExit(f"Docker DB reset failed: {rr.stderr[-300:]}")
            steps.append(run(["docker", "compose", "exec", "-T", "redis", "redis-cli", "FLUSHALL"]))
            (self.outdir / "db-reset.txt").write_text("\n".join((x.stdout or "") + (x.stderr or "") for x in steps))
        r = run(["docker", "compose", "up", "-d", "--build"], env=env)  # --build: image always matches the current code
        (self.outdir / "compose-up.txt").write_text(r.stdout + r.stderr)
        if r.returncode != 0:
            raise SystemExit("docker compose up failed: " + r.stderr[-500:])
        healthy = False
        for _ in range(90):  # all three APIs must report healthy, and Nginx must answer
            ps = run(["docker", "compose", "ps", "--format", "{{.Service}} {{.Health}}"]).stdout
            states = dict(l.split(" ", 1) for l in ps.splitlines() if " " in l)
            if all(states.get(a) == "healthy" for a in ("api1", "api2", "api3")) and http_ok(f"{DOCKER}/api/health"):
                healthy = True
                break
            time.sleep(1)
        if not healthy:
            raise SystemExit("Docker APIs did not become healthy")
        self.started_at = dt.datetime.now(dt.timezone.utc)
        log(f"Docker stack up (cache {'on' if self.cache else 'off'}, database {DOCKER_DB}): {row_counts(self)}")
        cfg = run(["docker", "compose", "exec", "-T", "api1", "printenv", "DATABASE_URL"]).stdout
        if not cfg.strip().endswith("/" + DOCKER_DB):
            raise SystemExit("Docker APIs are not using the test database")
        return self

    def stop(self):
        pass  # left running; restored to normal limits in the wrap-up step

    def metrics_lines(self):
        since = (self.started_at - dt.timedelta(seconds=5)).isoformat()
        lines = []
        for svc in ("api1", "api2", "api3"):
            out = run(["docker", "compose", "logs", "--no-log-prefix", "--since", since, svc]).stdout
            for l in out.splitlines():
                if '"runtimeMetrics"' in l:
                    try:
                        o = json.loads(l)
                        o["svc"] = svc
                        lines.append(json.dumps(o))
                    except ValueError:
                        pass
        return lines

    def flush_cache(self):
        run(["docker", "compose", "exec", "-T", "redis", "redis-cli", "FLUSHALL"])

    def sql(self, query):
        return run(["docker", "compose", "exec", "-T", "postgres", "psql", "-U", "marquee", "-d", DOCKER_DB, "-At", "-c", query]).stdout.strip()

    def sql_file(self, path):
        return run(["docker", "compose", "exec", "-T", "postgres", "psql", "-U", "marquee", "-d", DOCKER_DB], input=Path(path).read_text()).stdout


# ---------------------------------------------------------------- resource samplers
class Samplers:
    def __init__(self, outdir, system, docker):
        self.outdir, self.system, self.docker = outdir, system, docker
        self.stop_flag = threading.Event()
        self.procs, self.threads = [], []

    def start(self):
        top = open(self.outdir / "top.txt", "w")
        self.procs.append((subprocess.Popen(["top", "-l", "0", "-s", "1", "-n", "40", "-o", "cpu", "-stats", "pid,command,cpu,rsize"],
                                            stdout=top, stderr=subprocess.DEVNULL), top))
        self.threads.append(threading.Thread(target=self._pg, daemon=True))
        self.threads.append(threading.Thread(target=self._power, daemon=True))
        if self.docker:
            self.threads.append(threading.Thread(target=self._docker_stats, daemon=True))
        for t in self.threads:
            t.start()

    def _pg(self):
        q = "SELECT count(*) FILTER (WHERE state = 'active'), count(*) FROM pg_stat_activity WHERE datname = current_database()"
        with open(self.outdir / "pg.csv", "w") as f:
            f.write("epoch,active,total\n")
            while not self.stop_flag.is_set():
                t = time.time()
                out = self.system.sql(q)
                if "|" in out:
                    a, b = out.split("|")[:2]
                    f.write(f"{t:.1f},{a},{b}\n")
                    f.flush()
                self.stop_flag.wait(max(0.0, (2.0 if self.docker else 1.0) - (time.time() - t)))

    def _power(self):
        """Power source every 2 s (AC / Battery) and Low Power Mode: a laptop's speed can change with them."""
        with open(self.outdir / "power.csv", "w") as f:
            f.write("epoch,source,lowpowermode\n")
            while not self.stop_flag.is_set():
                t = time.time()
                b = subprocess.run(["pmset", "-g", "batt"], capture_output=True, text=True).stdout
                src = "AC" if "AC Power" in b else ("Battery" if "Battery Power" in b else "unknown")
                lp = re.search(r"lowpowermode\s+(\d)", subprocess.run(["pmset", "-g"], capture_output=True, text=True).stdout)
                f.write(f"{t:.1f},{src},{lp.group(1) if lp else '?'}\n")
                f.flush()
                self.stop_flag.wait(max(0.0, 2.0 - (time.time() - t)))

    def _docker_stats(self):
        p = subprocess.Popen(["docker", "stats", "--format", "{{json .}}"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                             text=True, env={**os.environ, "PATH": ENV_PATH})
        with open(self.outdir / "docker-stats.txt", "w") as f:
            for line in p.stdout:
                if self.stop_flag.is_set():
                    break
                s = ANSI.sub("", line).strip()  # docker stats redraws the screen with escape codes
                if s.startswith("{"):
                    f.write(f"{time.time():.1f}\t{s}\n")
                    f.flush()
        p.terminate()

    def stop(self):
        self.stop_flag.set()
        for p, f in self.procs:
            p.terminate()
            p.wait(5)
            f.close()
        for t in self.threads:
            t.join(5)


# ---------------------------------------------------------------- parsing helpers
ANSI = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")


def parse_docker_stats(path, start, end):
    """Per container: CPU % (100 = one full core, can exceed 100) avg/max and memory max, inside [start, end]."""
    p = Path(path)
    if not p.exists():
        return {}
    unit = {"B": 1 / 1048576, "KiB": 1 / 1024, "kB": 1 / 1024, "MiB": 1, "MB": 1, "GiB": 1024, "GB": 1024}
    per = {}
    for line in p.read_text(errors="ignore").splitlines():
        if "\t" not in line:
            continue
        t, js = line.split("\t", 1)
        js = ANSI.sub("", js).strip()
        if not (start <= float(t) <= end) or not js.startswith("{"):
            continue
        try:
            o = json.loads(js[: js.rindex("}") + 1])
        except ValueError:
            continue
        name = o["Name"].replace("marquee-", "").replace("-1", "")
        cpu = float(o["CPUPerc"].rstrip("%") or 0)
        m = re.match(r"([\d.]+)\s*([A-Za-z]+)", o["MemUsage"])
        mem = float(m.group(1)) * unit.get(m.group(2), 1) if m else 0.0
        per.setdefault(name, {"cpu": [], "mem": []})
        per[name]["cpu"].append(cpu)
        per[name]["mem"].append(mem)
    return {n: {"cpu_pct_avg": round(sum(v["cpu"]) / len(v["cpu"]), 1), "cpu_pct_max": round(max(v["cpu"]), 1),
                "mem_mb_max": round(max(v["mem"]), 1), "samples": len(v["cpu"])} for n, v in per.items() if v["cpu"]}

def parse_top(path, start, end, api_pid=None):
    """Average CPU (% of ONE core; 100 = one full core) and max memory per group, inside [start, end]."""
    groups = {"k6": [], "postgres": [], "redis": [], "api_node": [], "docker_vm": [], "machine_busy_pct": []}
    mem = {"api_node_mb": 0.0, "postgres_mb": 0.0}
    cur_t, cur, first = None, None, True

    def close():
        if cur is not None and cur_t is not None and start <= cur_t <= end:
            for k in ("k6", "postgres", "redis", "api_node", "docker_vm"):
                groups[k].append(cur[k])
            if cur["busy"] is not None:
                groups["machine_busy_pct"].append(cur["busy"])
            mem["api_node_mb"] = max(mem["api_node_mb"], cur["api_mb"])
            mem["postgres_mb"] = max(mem["postgres_mb"], cur["pg_mb"])

    for line in Path(path).read_text(errors="ignore").splitlines():
        m = re.match(r"^(\d{4}/\d{2}/\d{2} \d{2}:\d{2}:\d{2})$", line.strip())
        if m:
            close()
            ts = dt.datetime.strptime(m.group(1), "%Y/%m/%d %H:%M:%S").timestamp()
            cur_t = None if first else ts  # top's first sample has no valid CPU numbers
            first = False
            cur = {"k6": 0.0, "postgres": 0.0, "redis": 0.0, "api_node": 0.0, "docker_vm": 0.0, "busy": None, "api_mb": 0.0, "pg_mb": 0.0}
            continue
        if cur is None:
            continue
        m = re.match(r"^CPU usage: .*?([\d.]+)% idle", line)
        if m:
            cur["busy"] = round(100 - float(m.group(1)), 1)
            continue
        m = re.match(r"^\s*(\d+)\s+(.+?)\s+([\d.]+)\s+(\d+(?:\.\d+)?)([BKMG])[+-]?\s*$", line)
        if not m:
            continue
        pid, cmd, cpu = int(m.group(1)), m.group(2).strip(), float(m.group(3))
        size = float(m.group(4)) * {"B": 1 / 1048576, "K": 1 / 1024, "M": 1, "G": 1024}[m.group(5)]
        if cmd == "k6":
            cur["k6"] += cpu
        elif cmd.startswith("postgres"):
            cur["postgres"] += cpu
            cur["pg_mb"] += size
        elif cmd.startswith("redis-server"):
            cur["redis"] += cpu
        elif api_pid and pid == api_pid:
            cur["api_node"] += cpu
            cur["api_mb"] = size
        elif "Virtualiz" in cmd or cmd.startswith("com.docker"):
            cur["docker_vm"] += cpu
    close()
    avg = lambda xs: round(sum(xs) / len(xs), 1) if xs else None
    out = {f"{k}_cpu_avg" if k != "machine_busy_pct" else "machine_busy_pct_avg": avg(v) for k, v in groups.items()}
    out.update({f"{k}_cpu_max": (round(max(v), 1) if v else None) for k, v in groups.items() if k != "machine_busy_pct"})
    out.update({k: round(v, 1) for k, v in mem.items()})
    out["samples"] = len(groups["k6"])
    return out


def parse_power(path, start, end):
    """Which power sources / Low Power Mode values were seen inside [start, end]."""
    src, lp = set(), set()
    for line in path.read_text().splitlines()[1:]:
        t, a, b = line.split(",")
        if start <= float(t) <= end:
            src.add(a); lp.add(b)
    return {"sources": sorted(src), "lowpowermode": sorted(lp), "changed": len(src) > 1 or len(lp) > 1}


def parse_pg(path, start, end):
    act, tot = [], []
    p = Path(path)
    if not p.exists():
        return {}
    for line in p.read_text().splitlines()[1:]:
        t, a, b = line.split(",")
        if start <= float(t) <= end:
            act.append(int(a))
            tot.append(int(b))
    if not act:
        return {}
    return {"pg_active_avg": round(sum(act) / len(act), 1), "pg_active_max": max(act), "pg_conn_max": max(tot)}


def parse_api_metrics(lines, start, end):
    """Per server: CPU %, event-loop delay p99 (avg and worst second), DB pool waiting, memory."""
    per = {}
    for l in lines:
        if '"runtimeMetrics"' not in l:
            continue
        try:
            o = json.loads(l[l.index("{"):])
        except ValueError:
            continue
        t = dt.datetime.fromisoformat(o["t"].replace("Z", "+00:00")).timestamp()
        if not (start <= t <= end):
            continue
        per.setdefault(o.get("svc", "api"), []).append(o)
    out = {}
    for svc, xs in per.items():
        avg = lambda f: round(sum(f(x) for x in xs) / len(xs), 2)
        out[svc] = {
            "samples": len(xs),
            "cpu_pct_avg": avg(lambda x: x["cpuPct"]),
            "cpu_pct_max": max(x["cpuPct"] for x in xs),
            "event_loop_p99_ms_avg": avg(lambda x: x["eventLoopDelayMs"]["p99"]),
            "event_loop_p99_ms_max": max(x["eventLoopDelayMs"]["p99"] for x in xs),
            "pool_waiting_avg": avg(lambda x: x["pool"]["waiting"]),
            "pool_waiting_max": max(x["pool"]["waiting"] for x in xs),
            "pool_total_max": max(x["pool"]["total"] for x in xs),
            "rss_mb_max": max(x["rssMB"] for x in xs),
            "heap_mb_max": max(x["heapUsedMB"] for x in xs),
        }
        c0, c1 = xs[0].get("cache"), xs[-1].get("cache")  # running totals → difference over the window
        if c0 and c1:
            hits, misses = c1["hits"] - c0["hits"], c1["misses"] - c0["misses"]
            out[svc]["cache_hits"], out[svc]["cache_misses"] = hits, misses
            out[svc]["cache_hit_ratio"] = round(hits / (hits + misses), 4) if hits + misses else None
    return out


def metric(summary, name, key):
    m = summary["metrics"].get(name)
    return None if m is None else m["values"].get(key)


def trend(summary, name):
    m = summary["metrics"].get(name)
    if m is None:
        return None
    v = m["values"]
    return {k: (round(v[s], 2) if v.get(s) is not None else None) for k, s in
            [("avg", "avg"), ("p50", "med"), ("p90", "p(90)"), ("p95", "p(95)"), ("p99", "p(99)"), ("max", "max")]}


def t0_from(k6log):
    m = re.search(r"T0=(\d+)", Path(k6log).read_text(errors="ignore"))
    if not m:
        raise SystemExit(f"no T0 line in {k6log} (setup failed?)")
    return int(m.group(1)) / 1000.0


# ---------------------------------------------------------------- one fixed-rate run (capacity.js)
def fixed_rate_run(system, docker, outdir, mode, rate, warmup, measure, window=0, tokens=None, max_vus=1000, during=None):
    outdir.mkdir(parents=True, exist_ok=True)
    base = DOCKER if docker else LOCAL
    require_ac()
    samplers = Samplers(outdir, system, docker)
    samplers.start()
    time.sleep(2)  # let top produce its (invalid) first sample before the load starts
    args = ["k6", "run", "-q", "-e", f"BASE_URL={base}", "-e", f"MODE={mode}", "-e", f"RATE={rate}", "-e", f"WARMUP_SEC={warmup}",
            "-e", f"MEASURE_SEC={measure}", "-e", f"WINDOW_SEC={window}", "-e", f"MAX_VUS={max_vus}",
            "-e", f"SUMMARY={outdir / 'summary.json'}"]
    if tokens:
        args += ["-e", f"TOKENS={tokens}"]
    args.append(str(LOADTEST / "capacity.js"))
    with open(outdir / "k6.log", "w") as kl:
        k6 = subprocess.Popen(args, cwd=ROOT, stdout=kl, stderr=subprocess.STDOUT, env={**os.environ, "PATH": ENV_PATH})
        if during:
            threading.Thread(target=during, args=(outdir / "k6.log",), daemon=True).start()
        code = k6.wait()
    samplers.stop()
    if code not in (0, 99):  # 99 = a threshold (target) failed: that's a result, not a crash
        raise SystemExit(f"k6 exited {code}; see {outdir / 'k6.log'}")
    t0 = t0_from(outdir / "k6.log")
    start, end = t0 + warmup, t0 + warmup + measure
    s = json.loads((outdir / "summary.json").read_text())
    M = "phase:measure"
    res = {
        "mode": mode, "target_rate": rate, "warmup_s": warmup, "measure_s": measure,
        "window_utc": [dt.datetime.fromtimestamp(start, dt.timezone.utc).isoformat(), dt.datetime.fromtimestamp(end, dt.timezone.utc).isoformat()],
        "requests_measured": metric(s, f"http_reqs{{{M}}}", "count"),
        "read_requests_measured": metric(s, f"http_reqs{{{M},kind:read}}", "count"),
        "error_rate": metric(s, f"http_req_failed{{{M}}}", "rate"),
        "failed_requests": metric(s, f"http_req_failed{{{M}}}", "passes"),
        "read_ms": trend(s, f"http_req_duration{{{M},kind:read}}"),
        "per_endpoint_ms": {n: trend(s, f"http_req_duration{{{M},name:{n}}}") for n in ("movies", "showtimes", "show", "seatmap")},
        "vus_max": metric(s, "vus_max", "value") or metric(s, "vus_max", "max"),
    }
    res["requests_per_s"] = round(res["requests_measured"] / measure, 1) if res["requests_measured"] is not None else None
    dropped = (metric(s, "dropped_iterations{scenario:measure_browse}", "count") or 0)
    iters = (metric(s, "iterations{scenario:measure_browse}", "count") or 0)
    if mode == "mixed":
        dropped += metric(s, "dropped_iterations{scenario:measure_book}", "count") or 0
        iters += metric(s, "iterations{scenario:measure_book}", "count") or 0
        res["hold_ms"] = trend(s, f"http_req_duration{{{M},kind:hold}}")
        res["release_ms"] = trend(s, f"http_req_duration{{{M},kind:release}}")
        res["hold_requests"] = metric(s, f"http_reqs{{{M},kind:hold}}", "count")
        res["release_requests"] = metric(s, f"http_reqs{{{M},kind:release}}", "count")
        res["hold_results"] = {r: metric(s, f"hold_result{{{M},result:{r}}}", "count") or 0 for r in ("won", "taken", "active_hold", "other")}
    res["dropped_iterations"] = dropped
    res["dropped_ratio"] = round(dropped / (dropped + iters), 4) if (dropped + iters) else 0.0
    if window:
        wins = []
        for w in range(-(-measure // window)):
            wins.append({"window": w, "from_s": w * window, "requests": metric(s, f"http_reqs{{{M},win:{w}}}", "count"),
                         "error_rate": metric(s, f"http_req_failed{{{M},win:{w}}}", "rate"),
                         "read_ms": trend(s, f"http_req_duration{{{M},kind:read,win:{w}}}"),
                         "hold_ms": trend(s, f"http_req_duration{{{M},kind:hold,win:{w}}}") if mode == "mixed" else None})
        res["windows"] = wins
    api_pid = system.proc.pid if isinstance(system, LocalApi) else None
    res["resources_top"] = parse_top(outdir / "top.txt", start, end, api_pid)
    res["resources_pg"] = parse_pg(outdir / "pg.csv", start, end)
    res["power"] = parse_power(outdir / "power.csv", start, end)
    if docker:
        res["resources_docker"] = parse_docker_stats(outdir / "docker-stats.txt", start, end)
    lines = system.metrics_lines()
    (outdir / "api-metrics.jsonl").write_text("\n".join(l for l in lines if '"runtimeMetrics"' in l) + "\n")
    res["resources_api"] = parse_api_metrics(lines, start, end)
    res["judgement"] = judge(res)
    (outdir / "result.json").write_text(json.dumps(res, indent=1))
    if not power_ok(res["power"]):
        raise PowerChanged(f"power during {outdir.name}: {res['power']}")
    return res


def judge(r):
    """Pass only if EVERY target in REPORT.md §3 holds, including dropped iterations < 1%.
    Dropped iterations are a fail, not 'k6's limit': k6 skips a request when all its VUs are still waiting
    for earlier answers, i.e. when responses got slow. Whether the server or the shared CPU caused it is
    shown next to it by the recorded resources (API CPU, event-loop delay, k6 CPU), not guessed here."""
    reasons = []
    if r["read_ms"] is None or r["read_ms"]["p95"] is None:
        reasons.append("no read data")
    elif r["read_ms"]["p95"] >= TARGET_READ_P95:
        reasons.append(f"read p95 {r['read_ms']['p95']} ms ≥ {TARGET_READ_P95}")
    if r["mode"] == "mixed" and (r.get("hold_ms") is None or r["hold_ms"]["p95"] is None or r["hold_ms"]["p95"] >= TARGET_HOLD_P95):
        reasons.append(f"hold p95 {r.get('hold_ms') and r['hold_ms']['p95']} ms ≥ {TARGET_HOLD_P95}")
    if r["error_rate"] is None or r["error_rate"] >= TARGET_ERR:
        reasons.append(f"errors {r['error_rate']} ≥ {TARGET_ERR}")
    if r["mode"] == "mixed" and r["hold_results"]["other"] > 0:
        reasons.append(f"{r['hold_results']['other']} unexpected hold answers")
    if r["dropped_ratio"] >= TARGET_DROPPED:
        reasons.append(f"dropped {r['dropped_ratio']:.2%} (k6 could not start these requests on time: its VUs were all busy waiting for answers)")
    return {"verdict": "fail" if reasons else "pass", "reasons": reasons}


# ---------------------------------------------------------------- capacity ladder
def capacity(system, docker, outdir, mode, ladder_start, step_inc, granularity, measure, warmup, rest, tokens_fn, max_steps=20, max_vus=1000):
    tested = []

    def step(rate, label):
        tokens = tokens_fn() if mode == "mixed" else None
        log(f"  step {label}: {rate} /s")
        d = outdir / f"{len(tested) + 1:02d}-{label}-{rate}"
        for attempt in range(3):
            try:
                r = fixed_rate_run(system, docker, d, mode, rate, warmup, measure, tokens=tokens, max_vus=max_vus)
                break
            except PowerChanged as e:
                log(f"    POWER CHANGED during the step ({e}); step discarded and run again")
                shutil.rmtree(d, ignore_errors=True)
                time.sleep(rest)
        else:
            raise SystemExit("STOPPED: power kept changing")
        r["label"] = label
        tested.append(r)
        v = r["judgement"]
        log(f"    → {v['verdict']} | {r['requests_per_s']} req/s | read p95 {r['read_ms'] and r['read_ms']['p95']} ms"
            + (f" | hold p95 {r['hold_ms'] and r['hold_ms']['p95']} ms" if mode == "mixed" else "")
            + f" | err {r['error_rate']} | dropped {r['dropped_ratio']} | power {'/'.join(r['power']['sources'])}"
            + (" (POWER CHANGED DURING STEP)" if r["power"]["changed"] else "") + f" {'; '.join(v['reasons'])}")
        time.sleep(rest)
        return v["verdict"]

    system.flush_cache()  # each capacity test starts with an empty cache; warm-up fills it
    passes, fails = set(), set()
    rates = list(ladder_start)
    stop_reason = None
    # 1) step up until a step fails
    while len(tested) < max_steps:
        rate = rates.pop(0) if rates else (tested[-1]["target_rate"] + step_inc)
        if step(rate, "up") == "pass":
            passes.add(rate)
        else:
            fails.add(rate)
            stop_reason = "target failed"
            break
    else:
        stop_reason = f"step limit ({max_steps}) reached without a fail"
    # 2) close the gap between the highest pass and the lowest fail down to `granularity` (halving),
    #    then run the highest pass again to confirm it; if the confirm fails, that rate counts as a fail
    #    and the gap below it is closed the same way. No gap wider than `granularity` is left.
    safe, confirm_log = None, []
    while len(tested) < max_steps + 15:
        lo = max((p for p in passes if not fails or p < min(fails)), default=None)
        if lo is None:
            break  # nothing passed
        hi = min((f for f in fails if f > lo), default=None)
        if hi is not None and hi - lo > granularity:
            mid = round(((lo + hi) / 2) / granularity) * granularity
            if lo < mid < hi:
                (passes if step(mid, "refine") == "pass" else fails).add(mid)
                continue
        v = step(lo, "confirm")
        confirm_log.append({"rate": lo, "verdict": v})
        if v == "pass":
            safe = lo
            break
        passes.discard(lo)
        fails.add(lo)
    else:
        stop_reason = (stop_reason or "") + "; refine step limit reached"
    first_fail = min((f for f in fails if safe is None or f > safe), default=None)
    summary = {"mode": mode, "stop_reason": stop_reason, "breaking_point": first_fail, "safe_limit": safe,
               "gap_left": (first_fail - safe) if (first_fail and safe) else None, "granularity": granularity, "confirmations": confirm_log,
               "steps": [{"label": r["label"], "target_rate": r["target_rate"], "requests_per_s": r["requests_per_s"],
                          "verdict": r["judgement"]["verdict"], "reasons": r["judgement"]["reasons"]} for r in tested]}
    (outdir / "capacity.json").write_text(json.dumps(summary, indent=1))
    log(f"  RESULT: breaking point {first_fail}, safe limit {safe} ({stop_reason})")
    return summary


# ---------------------------------------------------------------- correctness helpers
def row_counts(system):
    q = ("SELECT (SELECT count(*) FROM users)||','||(SELECT count(*) FROM bookings)||','||"
         "(SELECT count(*) FROM idempotency_keys)||','||(SELECT count(*) FROM show_seats WHERE status <> 'AVAILABLE')||','||"
         "(SELECT count(*) FROM shows)||','||(SELECT count(*) FROM show_seats)")
    v = system.sql(q).split(",")
    keys = ["users", "bookings", "idempotency_keys", "show_seats_not_available", "shows", "show_seats"]
    return dict(zip(keys, map(int, v))) if len(v) == 6 else {"error": v}


def sql_proof(system, outdir):
    out = system.sql_file(LOADTEST / "check-double-bookings.sql")
    (outdir / "sql-proof.txt").write_text(out)
    nums = re.findall(r"^\s*(\d+)\s*$", out, re.M)
    proof = {"double_booked": int(nums[0]), "partial": int(nums[1]), "orphan": int(nums[2])} if len(nums) >= 3 else {"error": "could not parse"}
    log(f"  SQL proof: {proof}")
    return proof


def make_tokens(base, count, path):
    r = run(["node", str(LOADTEST / "tools" / "tokens.mjs"), base, str(count), str(path)])
    if r.returncode != 0:
        raise SystemExit("tokens failed: " + r.stderr[-800:])
    return str(path)


# ---------------------------------------------------------------- the tests
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("test")
    ap.add_argument("--smoke", action="store_true")
    ap.add_argument("--rate", type=int, help="fixed rate for T08/T09/T11/T16 (see the plan)")
    a = ap.parse_args()
    t, smoke = a.test.upper(), a.smoke
    out = (SCRATCH if smoke else STAGE / "raw") / t
    if out.exists():  # a test is always run as a whole: an older or broken attempt of the same test is replaced
        log(f"removing earlier attempt {out}")
        shutil.rmtree(out)
    out.mkdir(parents=True, exist_ok=True)
    docker = t in ("T12", "T13", "T14", "T15", "T16")
    base = DOCKER if docker else LOCAL
    meta = {"test": t, "smoke": smoke, "started_utc": dt.datetime.now(dt.timezone.utc).isoformat(), "base_url": base}
    tok_count = 20 if smoke else 1000
    tokens_path = SCRATCH / f"tokens-{t}.json"  # JWTs never go into the repo
    SCRATCH.mkdir(parents=True, exist_ok=True)
    W, MEAS, REST = (3, 5, 2) if smoke else (15, 60, 15)
    log(f"=== {t} {'(SMOKE)' if smoke else ''} → {out}")
    require_ac()
    meta["power_at_start"] = power_now()
    try:
        run_test(t, a, smoke, out, docker, base, meta, tok_count, tokens_path, W, MEAS, REST)
    except PowerChanged as e:
        log(f"STOPPED: {e}. The test is not valid and must be run again.")
        sys.exit(3)
    meta["finished_utc"] = dt.datetime.now(dt.timezone.utc).isoformat()
    (out / "test.json").write_text(json.dumps(meta, indent=1))
    log(f"=== {t} done → {out / 'test.json'}")


def short_k6(cmd):
    """k6 runs without samplers (race, duplicate key): must start AND end on the charger."""
    require_ac()
    r = run(cmd)
    if power_now() != ("AC", "0"):
        raise PowerChanged(f"power after {cmd[-1]}: {power_now()}")
    return r


def run_test(t, a, smoke, out, docker, base, meta, tok_count, tokens_path, W, MEAS, REST):

    if t == "T01":
        r = run(["npm", "test"], cwd=ROOT / "backend")
        (out / "jest.txt").write_text(r.stdout + r.stderr)
        m = re.search(r"Tests:\s+(.*)", r.stdout + r.stderr)
        meta["result"] = {"exit_code": r.returncode, "tests_line": m.group(1) if m else None}
        log(f"  {meta['result']}")
    elif t in ("T02", "T12", "T03", "T13"):
        system = DockerStack(True, out) if docker else LocalApi(True, out)
        if not docker:
            system.reset_db()
        system.start()
        try:
            meta["rows_before"] = row_counts(system)
            if t in ("T02", "T12"):
                vus = 30 if smoke else 300
                r = short_k6(["k6", "run", "-e", f"BASE_URL={base}", "-e", f"VUS={vus}", str(LOADTEST / "race.js")])
                (out / "k6.log").write_text(r.stdout + r.stderr)
                txt = r.stdout + r.stderr
                g = lambda p: (re.search(p, txt).group(1) if re.search(p, txt) else None)
                meta["result"] = {"k6_exit": r.returncode, "vus": vus, "holds_won": g(r"seat_holds_won\.+: (\d+)"),
                                  "unexpected": g(r"unexpected_responses\.+: (\d+)"), "http_failed": g(r"http_req_failed\.+: ([\d.]+%[^\n]*)"),
                                  "hold_p95": g(r"\{ name:hold \}\.+:.*?p\(95\)=([\d.]+\w+)"), "race_line": g(r"(Race on show[^\"]*)")}
            else:
                copies = 10 if smoke else 50
                r = short_k6(["k6", "run", "-e", f"BASE_URL={base}", "-e", f"COPIES={copies}", "-e", f"SUMMARY={out / 'summary.json'}", str(LOADTEST / "dup-key.js")])
                txt = r.stdout + r.stderr
                (out / "k6.log").write_text(txt)
                results = re.findall(r"DUP_RESULT status=(\d+) result=(\w+) bookingId=([\w-]*) replayed=(\w+)", txt)
                setup = re.search(r"DUP_SETUP email=(\S+) show=(\d+) seats=(\S+) key=(\S+)", txt)
                ids = sorted({x[2] for x in results if x[2]})
                db = {}
                if setup:
                    email, key = setup.group(1), setup.group(4)
                    db = {"bookings_for_user": int(system.sql(f"SELECT count(*) FROM bookings b JOIN users u ON u.id=b.user_id WHERE u.email='{email}'") or -1),
                          "idempotency_rows_for_key": int(system.sql(f"SELECT count(*) FROM idempotency_keys WHERE key='{key}'") or -1)}
                statuses = {}
                for x in results:
                    statuses[f"{x[0]} {x[1]}"] = statuses.get(f"{x[0]} {x[1]}", 0) + 1
                meta["result"] = {"k6_exit": r.returncode, "copies": copies, "answers": statuses, "distinct_booking_ids_in_201s": ids,
                                  "replayed_201s": sum(1 for x in results if x[0] == "201" and x[3] == "true"), "db": db,
                                  "pass": (len(ids) == 1 and db.get("bookings_for_user") == 1 and db.get("idempotency_rows_for_key") == 1
                                           and all(x[1] in ("created_or_replayed", "in_progress") for x in results) and len(results) == copies)}
            meta["sql_proof"] = sql_proof(system, out)
            meta["rows_after"] = row_counts(system)
            log(f"  {meta['result']}")
        finally:
            system.stop()
    elif t in ("T04", "T05", "T06", "T07", "T14", "T15"):
        mode = "browse" if t in ("T04", "T05", "T14") else "mixed"
        cache = t not in ("T05", "T07")
        system = DockerStack(cache, out) if docker else LocalApi(cache, out)
        if not docker:
            system.reset_db()
        system.start()
        try:
            meta["rows_before"] = row_counts(system)
            if smoke:
                ladder, inc, gran, maxs = ([20, 40], 20, 10, 3)
            elif mode == "browse":
                ladder, inc, gran, maxs = ([1000, 2000, 4000], 2000, 500, 20)
            else:
                ladder, inc, gran, maxs = ([500, 1000, 2000], 1000, 250, 20)
            meta["result"] = capacity(system, docker, out, mode, ladder, inc, gran, MEAS, W, REST,
                                      lambda: make_tokens(base, tok_count, tokens_path), max_steps=maxs)
            if mode == "mixed":
                meta["sql_proof"] = sql_proof(system, out)
            meta["rows_after"] = row_counts(system)
        finally:
            system.stop()
    elif t in ("T08", "T09"):
        if not a.rate:
            raise SystemExit("--rate is required (50% of the cache-off safe limit)")
        mode = "browse" if t == "T08" else "mixed"
        meta["result"] = {}
        for cache in (True, False):
            system = LocalApi(cache, out / f"cache-{'on' if cache else 'off'}")
            (out / f"cache-{'on' if cache else 'off'}").mkdir(parents=True, exist_ok=True)
            system.reset_db()  # both runs start from the same fresh database
            system.start()
            try:
                system.flush_cache()
                tokens = make_tokens(base, tok_count, tokens_path) if mode == "mixed" else None
                r = fixed_rate_run(system, False, out / f"cache-{'on' if cache else 'off'}" / "run", mode, a.rate, W, 10 if smoke else 120, tokens=tokens)
                meta["result"][f"cache_{'on' if cache else 'off'}"] = {"requests_per_s": r["requests_per_s"], "read_ms": r["read_ms"],
                                                                     "hold_ms": r.get("hold_ms"), "error_rate": r["error_rate"], "verdict": r["judgement"]}
                if mode == "mixed":
                    meta["result"][f"sql_proof_cache_{'on' if cache else 'off'}"] = sql_proof(system, out / f"cache-{'on' if cache else 'off'}")
            finally:
                system.stop()
            time.sleep(REST)
    elif t == "T10":
        system = LocalApi(True, out)
        system.reset_db()
        system.start()
        try:
            samplers = Samplers(out, system, False)
            samplers.start()
            time.sleep(2)
            vus, pause, warm, meas = (20, 1, 5, 10) if smoke else (1000, 5, 30, 180)
            require_ac()
            r = run(["k6", "run", "-q", "-e", f"BASE_URL={LOCAL}", "-e", f"VUS={vus}", "-e", f"PAUSE_SEC={pause}", "-e", f"WARMUP_SEC={warm}",
                     "-e", f"MEASURE_SEC={meas}", "-e", f"SUMMARY={out / 'summary.json'}", str(LOADTEST / "littles-law.js")])
            samplers.stop()
            (out / "k6.log").write_text(r.stdout + r.stderr)
            meta["power"] = parse_power(out / "power.csv", 0, float("inf"))
            if not power_ok(meta["power"]):
                raise PowerChanged(f"power during T10: {meta['power']}")
            s = json.loads((out / "summary.json").read_text())
            count = metric(s, "http_reqs{phase:measure}", "count")
            avg_ms = metric(s, "http_req_duration{phase:measure}", "avg")
            measured = count / meas
            predicted = vus / (avg_ms / 1000 + pause)
            meta["result"] = {"vus": vus, "pause_s": pause, "measure_s": meas, "requests_measured": count, "avg_response_ms": round(avg_ms, 3),
                              "measured_rps": round(measured, 2), "predicted_rps": round(predicted, 2),
                              "difference_pct": round((measured - predicted) / predicted * 100, 2),
                              "error_rate": metric(s, "http_req_failed{phase:measure}", "rate"),
                              "pass": abs(measured - predicted) / predicted <= 0.05}
            log(f"  {meta['result']}")
        finally:
            system.stop()
    elif t == "T11":
        if not a.rate:
            raise SystemExit("--rate is required (50% of the mixed cache-on safe limit)")
        system = LocalApi(True, out)
        system.reset_db()
        system.start()
        try:
            meta["rows_before"] = row_counts(system)
            system.flush_cache()
            tokens = make_tokens(base, tok_count, tokens_path)
            meas, win = (20, 10) if smoke else (1800, 300)
            r = fixed_rate_run(system, False, out / "run", "mixed", a.rate, W, meas, window=win, tokens=tokens)
            meta["result"] = {"requests_per_s": r["requests_per_s"], "verdict": r["judgement"], "windows": r["windows"]}
            meta["sql_proof"] = sql_proof(system, out)
            meta["rows_after"] = row_counts(system)
        finally:
            system.stop()
    elif t == "T16":
        if not a.rate:
            raise SystemExit("--rate is required (50% of the T14 safe limit)")
        system = DockerStack(True, out).start()
        stop_at, start_at, meas, win = (10, 20, 30, 10) if smoke else (60, 90, 180, 10)
        timeline = {}

        def chaos(k6log):
            while True:
                m = re.search(r"T0=(\d+)", Path(k6log).read_text(errors="ignore")) if Path(k6log).exists() else None
                if m:
                    break
                time.sleep(0.2)
            measure_start = int(m.group(1)) / 1000 + W
            time.sleep(max(0, measure_start + stop_at - time.time()))
            timeline["stop_issued"] = time.time()
            run(["docker", "compose", "stop", "api2"])
            timeline["stop_done"] = time.time()
            time.sleep(max(0, measure_start + start_at - time.time()))
            timeline["start_issued"] = time.time()
            run(["docker", "compose", "start", "api2"])
            timeline["start_done"] = time.time()
            timeline["measure_start"] = measure_start

        r = fixed_rate_run(system, True, out / "run", "browse", a.rate, W, meas, window=win, during=chaos)
        nginx = run(["docker", "compose", "logs", "--no-log-prefix", "--since", system.started_at.isoformat(), "nginx"]).stdout
        errs = [l for l in nginx.splitlines() if "[error]" in l and "upstream" in l]
        (out / "nginx-errors.txt").write_text("\n".join(errs) + "\n")
        rel = {k: round(v - timeline["measure_start"], 1) for k, v in timeline.items() if k != "measure_start"}
        meta["result"] = {"requests_measured": r["requests_measured"], "error_rate": r["error_rate"], "read_ms": r["read_ms"],
                          "timeline_s_from_measure_start": rel, "nginx_upstream_errors": len(errs), "windows": r["windows"],
                          "failed_requests": r["failed_requests"]}
        log(f"  failover: {meta['result']['failed_requests']} failed of {r['requests_measured']}; nginx upstream errors {len(errs)}; {rel}")
    else:
        raise SystemExit(f"unknown test {t}")


if __name__ == "__main__":
    main()
