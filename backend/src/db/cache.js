// Cache-aside on Redis (concepts §40, D-060).
//
//   cached(key, ttl, loader):  Redis hit → return it.  Miss → loader() (Postgres) → save with
//                              TTL → return it.  Redis off/down/slow → just loader().
//
// Correctness NEVER depends on this file: only read-only catalog data is cached, and holds /
// bookings / payments always go to Postgres. The worst a stale entry can do is show a seat as
// free that was just taken, and the hold request (atomic UPDATE in Postgres) still refuses it.
const config = require("../config");
const { getRedis, safely } = require("./redis");

const PREFIX = "cache:";
const SECOND_DELETE_MS = 1000;

// Single flight: if 500 requests miss the same key at once on this server, only ONE runs the
// DB query; the other 499 await the same promise (cache-stampede protection).
const inflight = new Map();

// Hit/miss counters for this process (shown in logs / handy when load testing).
const stats = { hits: 0, misses: 0 };

const enabled = () => config.cacheEnabled && Boolean(getRedis());

async function cached(key, ttlSeconds, loader) {
  if (!enabled()) return loader();
  const fullKey = PREFIX + key;

  const hit = await safely((c) => c.get(fullKey));
  if (hit !== null && hit !== undefined) {
    stats.hits++;
    return JSON.parse(hit);
  }
  stats.misses++;

  if (inflight.has(fullKey)) return inflight.get(fullKey);
  const promise = (async () => {
    const value = await loader(); // errors (e.g. 404) are thrown to every waiter and NOT cached
    // Don't await: saving to the cache must never slow down or fail the response.
    safely((c) => c.set(fullKey, JSON.stringify(value), { EX: ttlSeconds }));
    return value;
  })();
  inflight.set(fullKey, promise);
  try {
    return await promise;
  } finally {
    inflight.delete(fullKey);
  }
}

// Delete, don't update (an update can race and store an older value; after a delete the next
// reader rebuilds from Postgres). Called only AFTER the change is committed (we hear about
// changes via Postgres NOTIFY, which is delivered after COMMIT).
//
// The second delete ~1 s later closes the last gap: a reader that loaded the OLD data just
// before the commit could save it just after our first delete. Best effort; the TTL is the
// final safety net.
async function invalidate(...keys) {
  if (!getRedis() || keys.length === 0) return;
  const fullKeys = keys.map((k) => PREFIX + k);
  await safely((c) => c.del(fullKeys), null, 500);
  setTimeout(() => safely((c) => c.del(fullKeys), null, 500), SECOND_DELETE_MS).unref();
}

/** Deletes every cached key matching a pattern, e.g. "seatmap:*" (SCAN, never KEYS). */
async function invalidatePattern(pattern) {
  if (!getRedis()) return 0;
  return safely(
    async (c) => {
      let n = 0;
      for await (const batch of c.scanIterator({ MATCH: PREFIX + pattern, COUNT: 500 })) {
        const keys = Array.isArray(batch) ? batch : [batch];
        if (keys.length) n += await c.del(keys);
      }
      return n;
    },
    0,
    5000
  );
}

module.exports = { cached, invalidate, invalidatePattern, stats };
