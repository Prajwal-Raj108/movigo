// Runtime metrics switch for load testing (D-071): off by default, one JSON line per interval when on.
const config = require("../src/config");
const { startRuntimeMetrics } = require("../src/utils/runtimeMetrics");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test("is off by default (METRICS_LOG_MS not set → 0)", () => {
  expect(process.env.METRICS_LOG_MS).toBeUndefined();
  expect(config.metricsLogMs).toBe(0);
});

test("writes one JSON line per interval with CPU, event-loop delay, memory and DB pool; stop() ends it", async () => {
  const lines = [];
  const fakePool = { totalCount: 4, idleCount: 1, waitingCount: 2 };
  const cacheStats = { hits: 7, misses: 3 };
  const m = startRuntimeMetrics({ intervalMs: 20, pool: fakePool, cacheStats, write: (l) => lines.push(l) });
  await sleep(150);
  m.stop();
  const countAtStop = lines.length;
  await sleep(80);

  expect(countAtStop).toBeGreaterThanOrEqual(3);
  expect(lines.length).toBe(countAtStop); // nothing written after stop()
  for (const l of lines) expect(l.endsWith("\n")).toBe(true);

  const s = JSON.parse(lines[lines.length - 1]);
  expect(s.runtimeMetrics).toBe(true);
  expect(Number.isNaN(Date.parse(s.t))).toBe(false);
  expect(s.pid).toBe(process.pid);
  expect(typeof s.cpuPct).toBe("number");
  expect(s.cpuPct).toBeGreaterThanOrEqual(0);
  for (const k of ["p50", "p99", "max", "mean"]) {
    expect(typeof s.eventLoopDelayMs[k]).toBe("number");
    expect(s.eventLoopDelayMs[k]).toBeGreaterThanOrEqual(0);
  }
  expect(s.rssMB).toBeGreaterThan(0);
  expect(s.heapUsedMB).toBeGreaterThan(0);
  expect(s.pool).toEqual({ total: 4, idle: 1, waiting: 2 });
  expect(s.cache).toEqual({ hits: 7, misses: 3 });
});

test("event-loop delay is the EXTRA delay: ~0 when idle, ≈ the block length when the loop is blocked", async () => {
  const lines = [];
  const m = startRuntimeMetrics({ intervalMs: 300, pool: { totalCount: 0, idleCount: 0, waitingCount: 0 }, write: (l) => lines.push(l) });
  await sleep(320); // first interval: idle
  const blockUntil = Date.now() + 60;
  while (Date.now() < blockUntil); // second interval: one 60 ms block
  await sleep(300);
  m.stop();
  const [idle, blocked] = lines.map((l) => JSON.parse(l).eventLoopDelayMs);
  expect(idle.p50).toBeLessThan(5); // raw histogram would say ~10 ms here
  expect(blocked.max).toBeGreaterThanOrEqual(40);
  expect(blocked.max).toBeLessThan(80);
});
