// Runtime metrics for load testing (Stage 5, D-071). OFF unless METRICS_LOG_MS > 0.
//
// Every interval it writes ONE JSON line to stdout, independent of LOG_LEVEL (load tests run
// with LOG_LEVEL=warn so per-request logs don't slow the server down):
//   {"runtimeMetrics":true,"t":"2026-12-14T10:00:01.000Z","pid":123,
//    "cpuPct":87.5,                       ← this process's CPU over the interval (100 = one full core)
//    "eventLoopDelayMs":{"p50":..,"p99":..,"max":..,"mean":..},  ← how much LATER than planned the loop ran (0 = on time)
//    "rssMB":..,"heapUsedMB":..,
//    "pool":{"total":..,"idle":..,"waiting":..},               ← DB connections; waiting > 0 = DB pool is the bottleneck
//    "cache":{"hits":..,"misses":..}}                         ← running totals of THIS process's cache lookups
//                                                               (Redis's own hit counters also count rate-limiter reads)
//
// Why these: Node runs our JavaScript on one thread, so a rising event-loop delay or cpuPct near
// 100 means the API process is the limit; pool.waiting > 0 means requests queue for a DB connection.
const { monitorEventLoopDelay } = require("perf_hooks");

const NS_PER_MS = 1e6;
const RESOLUTION_MS = 10;
const round = (n) => Math.round(n * 100) / 100;
// Node's histogram measures the time between its own sampling ticks, so an idle loop reads about
// RESOLUTION_MS (≈ 10 ms), not 0. We report only the EXTRA delay beyond the tick (checked 2026-12-14:
// idle ≈ 10.4 ms raw → ≈ 0.4 ms reported; a 50 ms block → ≈ 45 ms reported).
const extraMs = (ns) => round(Math.max(0, ns / NS_PER_MS - RESOLUTION_MS));

function startRuntimeMetrics({ intervalMs, pool, cacheStats = null, write = (line) => process.stdout.write(line) }) {
  const delay = monitorEventLoopDelay({ resolution: RESOLUTION_MS });
  delay.enable();
  let lastCpu = process.cpuUsage();
  let lastTime = process.hrtime.bigint();

  const timer = setInterval(() => {
    const now = process.hrtime.bigint();
    const cpu = process.cpuUsage(lastCpu); // microseconds of CPU since the last sample
    const elapsedUs = Number(now - lastTime) / 1000;
    lastCpu = process.cpuUsage();
    lastTime = now;
    const mem = process.memoryUsage();
    const sample = {
      runtimeMetrics: true,
      t: new Date().toISOString(),
      pid: process.pid,
      cpuPct: round(((cpu.user + cpu.system) / elapsedUs) * 100),
      eventLoopDelayMs: {
        p50: extraMs(delay.percentile(50)),
        p99: extraMs(delay.percentile(99)),
        max: extraMs(delay.max),
        mean: extraMs(delay.mean),
      },
      rssMB: round(mem.rss / 1048576),
      heapUsedMB: round(mem.heapUsed / 1048576),
      pool: { total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount },
    };
    if (cacheStats) sample.cache = { hits: cacheStats.hits, misses: cacheStats.misses };
    delay.reset();
    write(JSON.stringify(sample) + "\n");
  }, intervalMs);
  timer.unref(); // never keeps the process alive on shutdown

  return {
    stop() {
      clearInterval(timer);
      delay.disable();
    },
  };
}

module.exports = { startRuntimeMetrics };
