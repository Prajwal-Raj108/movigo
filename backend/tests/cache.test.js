// Stage 4: Redis cache + seat-change notifications + live updates.
// Needs a local Redis (TEST_REDIS_URL, database 15). Skipped when it isn't configured.
const http = require("http");
const { io: connect } = require("socket.io-client");
const config = require("../src/config");
const { startServer, resetDb, seedShow, createUser, hold, pool } = require("./helpers");
const { getRedis, closeRedis } = require("../src/db/redis");
const { stats } = require("../src/db/cache");
const { startSeatChangeListener } = require("../src/realtime/seatChanges");
const { attachSocketServer } = require("../src/realtime/socket");
const { createApp } = require("../src/app");

const run = config.redisUrl ? describe : describe.skip;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Waits until `fn()` is truthy (or fails after `ms`).
async function eventually(fn, ms = 2000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("condition not met in time");
    await sleep(25);
  }
}

run("Redis cache and seat-change notifications", () => {
  let server, api, redis;

  beforeAll(async () => {
    config.cacheEnabled = true; // on for this file only (off by default in tests)
    ({ server, api } = await startServer());
    redis = getRedis();
    await eventually(() => redis.isReady);
  });
  afterAll(async () => {
    server.close();
    await closeRedis();
    await pool.end();
  });
  beforeEach(async () => {
    await resetDb();
    await redis.flushDb(); // database 15 only (TEST_REDIS_URL)
  });

  const seatMap = async (showId) => (await api.get(`/api/shows/${showId}/seats`)).body.seats;
  const statusOf = (seats, id) => seats.find((s) => s.id === id).status;

  test("cache-aside: the second read is served from Redis", async () => {
    const { showId } = await seedShow({ seats: 4 });
    const hits = stats.hits;
    await seatMap(showId); // miss → Postgres → saved
    expect(await redis.exists(`cache:seatmap:${showId}`)).toBe(1);
    expect(await redis.ttl(`cache:seatmap:${showId}`)).toBeGreaterThan(50); // 60 s TTL
    await seatMap(showId); // hit
    expect(stats.hits).toBe(hits + 1);
  });

  test("without invalidation the cache would be stale (why the listener exists)", async () => {
    const { showId, seatIds } = await seedShow({ seats: 4 });
    const user = await createUser();
    await seatMap(showId); // cached: all AVAILABLE
    await hold(api, user, showId, [seatIds[0]]).expect(201); // no listener running in this test
    expect(statusOf(await seatMap(showId), seatIds[0])).toBe("AVAILABLE"); // stale!
  });

  test("lazy expiry is applied to CACHED seat maps (expired hold shows as AVAILABLE)", async () => {
    const { showId, seatIds } = await seedShow({ seats: 4 });
    const user = await createUser();
    await hold(api, user, showId, [seatIds[0]]).expect(201);
    // The hold runs out. No job runs, nothing clears the cache.
    await pool.query("UPDATE show_seats SET hold_expires_at = NOW() - interval '1 second' WHERE id = $1", [seatIds[0]]);
    const first = await seatMap(showId); // miss: caches status HELD + the past deadline
    const cachedCopy = JSON.parse(await redis.get(`cache:seatmap:${showId}`));
    expect(cachedCopy.find((s) => s.id === seatIds[0]).status).toBe("HELD");
    expect(statusOf(first, seatIds[0])).toBe("AVAILABLE");
    expect(statusOf(await seatMap(showId), seatIds[0])).toBe("AVAILABLE"); // hit: still right
  });

  test("a committed hold clears the cached map and is announced once per show", async () => {
    const { showId, seatIds } = await seedShow({ seats: 4 });
    const user = await createUser();
    const events = [];
    const listener = startSeatChangeListener((id, seats) => events.push({ id, seats }));
    try {
      await sleep(300); // LISTEN is set up
      await seatMap(showId); // cache it
      await hold(api, user, showId, [seatIds[0], seatIds[1]]).expect(201);
      await eventually(() => events.length === 1);
      expect(events[0].id).toBe(showId);
      expect(events[0].seats).toEqual(
        expect.arrayContaining([{ id: seatIds[0], status: "HELD" }, { id: seatIds[1], status: "HELD" }])
      );
      await eventually(async () => (await redis.exists(`cache:seatmap:${showId}`)) === 0);
      expect(statusOf(await seatMap(showId), seatIds[0])).toBe("HELD"); // rebuilt, fresh
    } finally {
      await listener.stop();
    }
  });

  test("a rolled-back hold (all or none) announces nothing", async () => {
    const { showId, seatIds } = await seedShow({ seats: 4 });
    const [a, b] = [await createUser("a"), await createUser("b")];
    await hold(api, a, showId, [seatIds[1]]).expect(201); // seat 1 taken
    const events = [];
    const listener = startSeatChangeListener((id, seats) => events.push(seats));
    try {
      await sleep(300);
      // b wants seats 0 + 1: seat 0 is updated, seat 1 fails → ROLLBACK
      await hold(api, b, showId, [seatIds[0], seatIds[1]]).expect(409);
      await sleep(300);
      expect(events).toEqual([]); // NOTIFY inside a rolled-back transaction is never delivered
    } finally {
      await listener.stop();
    }
  });

  test("live: a browser watching the show receives the change over Socket.IO", async () => {
    const { showId, seatIds } = await seedShow({ seats: 4 });
    const user = await createUser();
    const live = http.createServer(createApp());
    await new Promise((r) => live.listen(0, r));
    const { io, emitSeatChanges } = attachSocketServer(live);
    const listener = startSeatChangeListener(emitSeatChanges);
    const socket = connect(`http://localhost:${live.address().port}`, { transports: ["websocket"] });
    try {
      await new Promise((r) => socket.on("connect", r));
      const received = new Promise((r) => socket.on("seats", r));
      socket.emit("watch", showId);
      await sleep(300);
      await hold(api, user, showId, [seatIds[2]]).expect(201);
      const msg = await received;
      expect(msg).toEqual({ showId, seats: [{ id: seatIds[2], status: "HELD" }] });
    } finally {
      socket.close();
      await listener.stop();
      io.close();
    }
  });
});
