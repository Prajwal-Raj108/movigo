#!/usr/bin/env python3
"""Self-check of the capacity search in stage5.py (REPORT §6 Part 3) WITHOUT any load: it replaces each k6 step
with a simulated server whose limit is known, and checks that the search finds it with no gap wider than the
granularity. 'flaky' rates pass the first time and fail when run again (like a step right at the edge).
    python3 -I loadtest/tools/ladder_selftest.py        → prints every step taken, ends with ALL OK"""
import importlib.util, tempfile
from pathlib import Path

spec = importlib.util.spec_from_file_location("s5", Path(__file__).resolve().parent / "stage5.py")
s5 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(s5)
s5.time.sleep = lambda x: None
s5.log = lambda m: None


class FakeSystem:
    def flush_cache(self):
        pass


def case(name, limit, flaky=(), ladder=(1000, 2000, 4000), inc=2000, gran=500, expect=None):
    seen = {}

    def fake_step(system, docker, outdir, mode, rate, *a, **k):
        n = seen.get(rate, 0)
        seen[rate] = n + 1
        ok = rate <= limit and not (rate in flaky and n >= 1)
        return {"target_rate": rate, "requests_per_s": rate, "read_ms": {"p95": 1}, "error_rate": 0, "dropped_ratio": 0,
                "power": {"sources": ["AC"], "lowpowermode": ["0"], "changed": False},
                "judgement": {"verdict": "pass" if ok else "fail", "reasons": []}}

    s5.fixed_rate_run = fake_step
    r = s5.capacity(FakeSystem(), False, Path(tempfile.mkdtemp()), "browse", list(ladder), inc, gran, 60, 15, 0, None)
    print(f"{name}: true limit {limit} → safe {r['safe_limit']}, breaking {r['breaking_point']}, gap {r['gap_left']}")
    print("   steps:", [(x["label"], x["target_rate"], x["verdict"]) for x in r["steps"]])
    assert (r["safe_limit"], r["breaking_point"]) == expect, f"{name}: expected {expect}"
    assert r["gap_left"] is None or r["gap_left"] <= gran


case("between ladder rates", 12700, expect=(12500, 13000))
case("exactly on a ladder rate", 6000, expect=(6000, 6500))
case("passes going up, fails its confirm, gap below closed", 4000, flaky=(4000,), expect=(3500, 4000))
case("refined pass fails its confirm", 6600, flaky=(6500,), expect=(6000, 6500))
case("mixed ladder (250 granularity)", 4800, ladder=(500, 1000, 2000), inc=1000, gran=250, expect=(4750, 5000))
case("first step already fails", 500, expect=(None, 1000))
print("ALL OK")
