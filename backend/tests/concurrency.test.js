// ⭐ The tests that prove the core guarantees under REAL concurrency (many requests in flight
// at once against a real Postgres). Race conditions never show up when clicking by hand.
const { Client } = require("pg");
const config = require("../src/config");
const { startServer, resetDb, seedShow, createUser, hold, shuffle, pool } = require("./helpers");

let server, api;
beforeAll(async () => ({ server, api } = await startServer()));
afterAll(async () => {
  server.close();
  await pool.end();
});
beforeEach(resetDb);

test("50 users race for the same seat → exactly one wins (no double booking)", async () => {
  const { showId, seatIds } = await seedShow();
  const users = await Promise.all(Array.from({ length: 50 }, (_, i) => createUser(`racer${i}`)));

  const responses = await Promise.all(users.map((u) => hold(api, u, showId, [seatIds[0]])));

  const won = responses.filter((r) => r.status === 201);
  const lost = responses.filter((r) => r.status === 409);
  expect(won).toHaveLength(1);
  expect(lost).toHaveLength(49);
  lost.forEach((r) => expect(r.body.error.code).toBe("SEATS_TAKEN"));

  // The database agrees: one HELD seat, owned by the winner's booking; one pending booking.
  const seat = await pool.query("SELECT status, booking_id FROM show_seats WHERE id = $1", [seatIds[0]]);
  expect(seat.rows[0]).toEqual({ status: "HELD", booking_id: won[0].body.booking.id });
  const pending = await pool.query("SELECT count(*)::int AS n FROM bookings WHERE status = 'PAYMENT_PENDING'");
  expect(pending.rows[0].n).toBe(1);
});

test("overlapping multi-seat holds in random click order → no deadlocks, no seat held twice", async () => {
  const { showId, seatIds } = await seedShow();
  const pool6 = seatIds.slice(0, 6); // 30 users fight over 6 seats, 3 seats each
  const users = await Promise.all(Array.from({ length: 30 }, (_, i) => createUser(`grp${i}`)));

  const responses = await Promise.all(users.map((u) => hold(api, u, showId, shuffle(pool6).slice(0, 3))));

  // Every request finished cleanly: success or "taken". A deadlock would surface as a 500.
  responses.forEach((r) => expect([201, 409]).toContain(r.status));
  const winners = responses.filter((r) => r.status === 201);
  expect(winners.length).toBeGreaterThanOrEqual(1);
  expect(winners.length).toBeLessThanOrEqual(2); // 6 seats / 3 per user

  // No seat belongs to two pending bookings.
  const dup = await pool.query(
    `SELECT bs.show_seat_id, count(*) FROM booking_seats bs
     JOIN bookings b ON b.id = bs.booking_id AND b.status = 'PAYMENT_PENDING'
     GROUP BY bs.show_seat_id HAVING count(*) > 1`
  );
  expect(dup.rows).toEqual([]);

  // Every winner holds exactly its seats; losers left nothing behind (all or none).
  for (const w of winners) {
    const held = await pool.query("SELECT id FROM show_seats WHERE booking_id = $1 AND status = 'HELD' ORDER BY id", [
      w.body.booking.id,
    ]);
    expect(held.rows.map((r) => Number(r.id))).toEqual(w.body.booking.seats.map((s) => s.id).sort((a, b) => a - b));
  }
  const heldTotal = await pool.query("SELECT count(*)::int AS n FROM show_seats WHERE status = 'HELD'");
  expect(heldTotal.rows[0].n).toBe(winners.length * 3);
});

test("control experiment: locking in DIFFERENT orders really deadlocks (why we sort)", async () => {
  // Two raw transactions, no sorting: A locks seat 1 then 2, B locks seat 2 then 1.
  const { seatIds } = await seedShow({ seats: 2 });
  const [s1, s2] = seatIds;
  const a = new Client({ connectionString: config.databaseUrl });
  const b = new Client({ connectionString: config.databaseUrl });
  await a.connect();
  await b.connect();
  const touch = (c, id) => c.query("UPDATE show_seats SET price_paise = price_paise WHERE id = $1", [id]);
  try {
    await a.query("BEGIN");
    await b.query("BEGIN");
    await touch(a, s1); // A holds 1
    await touch(b, s2); // B holds 2
    // A waits for 2 (held by B) while B waits for 1 (held by A) → circular wait.
    const results = await Promise.allSettled([touch(a, s2), touch(b, s1)]);
    const deadlocks = results.filter((r) => r.status === "rejected" && r.reason.code === "40P01");
    expect(deadlocks).toHaveLength(1); // Postgres detected it (~1 s) and killed one transaction
  } finally {
    await a.query("ROLLBACK").catch(() => {});
    await b.query("ROLLBACK").catch(() => {});
    await a.end();
    await b.end();
  }
});

test("same user, two tabs, two holds at once for one show → only one pending hold", async () => {
  const { showId, seatIds } = await seedShow();
  const user = await createUser("twotabs");
  const [r1, r2] = await Promise.all([hold(api, user, showId, [seatIds[0]]), hold(api, user, showId, [seatIds[5]])]);
  const statuses = [r1.status, r2.status].sort();
  expect(statuses).toEqual([201, 409]);
  expect([r1, r2].find((r) => r.status === 409).body.error.code).toBe("ACTIVE_HOLD_EXISTS");
  const held = await pool.query("SELECT count(*)::int AS n FROM show_seats WHERE status = 'HELD'");
  expect(held.rows[0].n).toBe(1); // the loser's seat was rolled back
});
