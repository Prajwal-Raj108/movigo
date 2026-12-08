// The cleanup job: tidies expired holds, is idempotent, never blocks on rows users are using.
const { Client } = require("pg");
const config = require("../src/config");
const { expireHolds } = require("../src/jobs/expireHolds");
const { startServer, resetDb, seedShow, createUser, hold, pool } = require("./helpers");

let server, api;
beforeAll(async () => ({ server, api } = await startServer()));
afterAll(async () => {
  server.close();
  await pool.end();
});
beforeEach(resetDb);

async function expire(bookingId) {
  await pool.query("UPDATE show_seats SET hold_expires_at = NOW() - interval '1 second' WHERE booking_id = $1", [bookingId]);
  await pool.query("UPDATE bookings SET expires_at = NOW() - interval '1 second' WHERE id = $1", [bookingId]);
}

test("frees expired holds, leaves active holds alone, and is idempotent", async () => {
  const { showId, seatIds } = await seedShow();
  const old = (await hold(api, await createUser("old"), showId, seatIds.slice(0, 2))).body.booking;
  const active = (await hold(api, await createUser("active"), showId, [seatIds[5]])).body.booking;
  await expire(old.id);

  expect(await expireHolds()).toMatchObject({ bookingsExpired: 1, seatsFreed: 2 });
  expect(await expireHolds()).toMatchObject({ bookingsExpired: 0, seatsFreed: 0 }); // second run: nothing to do

  const statuses = await pool.query("SELECT id, status FROM bookings");
  const byId = Object.fromEntries(statuses.rows.map((r) => [r.id, r.status]));
  expect(byId[old.id]).toBe("EXPIRED");
  expect(byId[active.id]).toBe("PAYMENT_PENDING");
  const seat5 = await pool.query("SELECT status FROM show_seats WHERE id = $1", [seatIds[5]]);
  expect(seat5.rows[0].status).toBe("HELD");
});

test("SKIP LOCKED: a seat locked by someone else right now is skipped, not waited on", async () => {
  const { showId, seatIds } = await seedShow();
  const booking = (await hold(api, await createUser(), showId, seatIds.slice(0, 2))).body.booking;
  await expire(booking.id);

  const other = new Client({ connectionString: config.databaseUrl });
  await other.connect();
  try {
    await other.query("BEGIN");
    await other.query("SELECT id FROM show_seats WHERE id = $1 FOR UPDATE", [seatIds[0]]); // a user is busy with seat 0

    const started = Date.now();
    const result = await expireHolds();
    expect(Date.now() - started).toBeLessThan(1000); // did not wait for the lock
    expect(result.seatsFreed).toBe(1); // seat 1 freed, seat 0 skipped for next round
  } finally {
    await other.query("ROLLBACK");
    await other.end();
  }
  expect((await expireHolds()).seatsFreed).toBe(1); // next round picks up seat 0
});

test("deletes idempotency keys stuck IN_PROGRESS (server died mid-request)", async () => {
  const user = await createUser();
  await pool.query(
    `INSERT INTO idempotency_keys (user_id, key, endpoint, request_hash, status, created_at)
     VALUES ($1, 'stuck', 'create-hold', 'x', 'IN_PROGRESS', NOW() - interval '10 minutes'),
            ($1, 'fresh', 'create-hold', 'x', 'IN_PROGRESS', NOW())`,
    [user.id]
  );
  expect((await expireHolds()).keysDeleted).toBe(1);
  const left = await pool.query("SELECT key FROM idempotency_keys");
  expect(left.rows.map((r) => r.key)).toEqual(["fresh"]);
});
