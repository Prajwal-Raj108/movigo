// Duplicate requests (double-clicks, retries) must not create duplicate bookings.
const crypto = require("crypto");
const { startServer, resetDb, seedShow, createUser, hold, pool } = require("./helpers");

let server, api;
beforeAll(async () => ({ server, api } = await startServer()));
afterAll(async () => {
  server.close();
  await pool.end();
});
beforeEach(resetDb);

const bookingCount = async () => (await pool.query("SELECT count(*)::int AS n FROM bookings")).rows[0].n;

test("retry with the same key replays the first response, no second booking", async () => {
  const { showId, seatIds } = await seedShow();
  const user = await createUser();
  const key = crypto.randomUUID();

  const first = await hold(api, user, showId, [seatIds[0]], key);
  const retry = await hold(api, user, showId, [seatIds[0]], key);

  expect(first.status).toBe(201);
  expect(retry.status).toBe(201);
  expect(retry.headers["idempotent-replayed"]).toBe("true");
  expect(retry.body).toEqual(first.body);
  expect(await bookingCount()).toBe(1);
});

test("10 identical requests at the same instant → exactly one booking", async () => {
  const { showId, seatIds } = await seedShow();
  const user = await createUser();
  const key = crypto.randomUUID();

  const responses = await Promise.all(Array.from({ length: 10 }, () => hold(api, user, showId, [seatIds[0]], key)));

  // Each one is either the real result, a replay of it, or "still in progress".
  responses.forEach((r) => expect([201, 409]).toContain(r.status));
  responses.filter((r) => r.status === 409).forEach((r) => expect(r.body.error.code).toBe("REQUEST_IN_PROGRESS"));
  const ids = new Set(responses.filter((r) => r.status === 201).map((r) => r.body.booking.id));
  expect(ids.size).toBe(1);
  expect(await bookingCount()).toBe(1);
});

test("a failed attempt is replayed too (same action → same answer)", async () => {
  const { showId, seatIds } = await seedShow();
  await hold(api, await createUser("winner"), showId, [seatIds[0]]);
  const user = await createUser();
  const key = crypto.randomUUID();
  const first = await hold(api, user, showId, [seatIds[0]], key);
  const retry = await hold(api, user, showId, [seatIds[0]], key);
  expect(first.status).toBe(409);
  expect(retry.status).toBe(409);
  expect(retry.headers["idempotent-replayed"]).toBe("true");
});

test("same key with a different body is rejected", async () => {
  const { showId, seatIds } = await seedShow();
  const user = await createUser();
  const key = crypto.randomUUID();
  await hold(api, user, showId, [seatIds[0]], key);
  const res = await hold(api, user, showId, [seatIds[1]], key);
  expect(res.status).toBe(422);
  expect(res.body.error.code).toBe("IDEMPOTENCY_KEY_REUSED");
});

test("missing or malformed key is rejected", async () => {
  const { showId, seatIds } = await seedShow();
  const user = await createUser();
  const missing = await api
    .post(`/api/shows/${showId}/holds`)
    .set("Authorization", `Bearer ${user.token}`)
    .send({ seatIds: [seatIds[0]] });
  expect(missing.status).toBe(400);
  expect(missing.body.error.code).toBe("IDEMPOTENCY_KEY_REQUIRED");
  const bad = await hold(api, user, showId, [seatIds[0]], "not-a-uuid");
  expect(bad.status).toBe(400);
});

test("keys are per user: two users with the same key don't collide", async () => {
  const { showId, seatIds } = await seedShow();
  const key = crypto.randomUUID();
  const a = await hold(api, await createUser("a"), showId, [seatIds[0]], key);
  const b = await hold(api, await createUser("b"), showId, [seatIds[1]], key);
  expect(a.status).toBe(201);
  expect(b.status).toBe(201);
  expect(b.headers["idempotent-replayed"]).toBeUndefined();
  expect(await bookingCount()).toBe(2);
});
