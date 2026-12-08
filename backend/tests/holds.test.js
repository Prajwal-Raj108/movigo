// Holding seats: rules, all-or-none, lazy expiry, seat map.
const { startServer, resetDb, seedShow, createUser, hold, pool } = require("./helpers");

let server, api;
beforeAll(async () => ({ server, api } = await startServer()));
afterAll(async () => {
  server.close();
  await pool.end();
});
beforeEach(resetDb);

test("holds seats, computes the amount on the server, returns the booking", async () => {
  const { showId, seatIds } = await seedShow({ pricePaise: 25050 });
  const user = await createUser();
  const res = await hold(api, user, showId, [seatIds[3], seatIds[1]]);
  expect(res.status).toBe(201);
  expect(res.body.booking).toMatchObject({ status: "PAYMENT_PENDING", amountPaise: 50100 });
  expect(res.body.booking.seats.map((s) => s.id)).toEqual([seatIds[1], seatIds[3]]);
  expect(new Date(res.body.booking.expiresAt).getTime()).toBeGreaterThan(Date.now() + 4 * 60 * 1000);
});

test("all or none: if one seat is taken, none of the others stay held", async () => {
  const { showId, seatIds } = await seedShow();
  const first = await createUser("first");
  const second = await createUser("second");
  expect((await hold(api, first, showId, [seatIds[3]])).status).toBe(201);

  const res = await hold(api, second, showId, seatIds.slice(0, 4)); // seat index 3 is taken
  expect(res.status).toBe(409);
  expect(res.body.error).toMatchObject({ code: "SEATS_TAKEN", details: { seatId: seatIds[3] } });

  const { rows } = await pool.query("SELECT id, status FROM show_seats WHERE id = ANY($1) ORDER BY id", [
    seatIds.slice(0, 3),
  ]);
  rows.forEach((r) => expect(r.status).toBe("AVAILABLE"));
  const bookings = await pool.query("SELECT count(*)::int AS n FROM bookings WHERE user_id = $1", [second.id]);
  expect(bookings.rows[0].n).toBe(0); // the booking row was rolled back too
});

test("rejects bad seat selections", async () => {
  const { showId, seatIds } = await seedShow({ seats: 20 });
  const other = await seedShow({ seats: 2 }); // a second show
  const user = await createUser();

  const dup = await hold(api, user, showId, [seatIds[0], seatIds[0]]);
  expect(dup.body.error.code).toBe("DUPLICATE_SEATS");

  const foreign = await hold(api, user, showId, [seatIds[0], other.seatIds[0]]);
  expect(foreign.status).toBe(400);
  expect(foreign.body.error.code).toBe("INVALID_SEATS");

  const tooMany = await hold(api, user, showId, seatIds.slice(0, 11));
  expect(tooMany.status).toBe(422);
  expect(tooMany.body.error.code).toBe("TOO_MANY_SEATS");

  const empty = await hold(api, user, showId, []);
  expect(empty.status).toBe(400);

  const noShow = await hold(api, user, 999999, [seatIds[0]]);
  expect(noShow.status).toBe(404);
});

test("cannot hold seats for a show that already started", async () => {
  const { showId, seatIds } = await seedShow({ startsInMinutes: -10 });
  const res = await hold(api, await createUser(), showId, [seatIds[0]]);
  expect(res.status).toBe(422);
  expect(res.body.error.code).toBe("SHOW_STARTED");
});

test("requires login", async () => {
  const { showId, seatIds } = await seedShow();
  const res = await api.post(`/api/shows/${showId}/holds`).send({ seatIds: [seatIds[0]] });
  expect(res.status).toBe(401);
});

test("lazy expiry: an expired hold is shown AVAILABLE and can be taken by someone else", async () => {
  const { showId, seatIds } = await seedShow();
  const a = await createUser("a");
  const b = await createUser("b");
  const first = await hold(api, a, showId, [seatIds[0]]);
  expect(first.status).toBe(201);

  // Time travel: make A's hold expire (the cleanup job has NOT run).
  await pool.query("UPDATE show_seats SET hold_expires_at = NOW() - interval '1 second' WHERE id = $1", [seatIds[0]]);
  await pool.query("UPDATE bookings SET expires_at = NOW() - interval '1 second' WHERE id = $1", [first.body.booking.id]);

  const map = await api.get(`/api/shows/${showId}/seats`);
  expect(map.body.seats.find((s) => s.id === seatIds[0]).status).toBe("AVAILABLE");

  const second = await hold(api, b, showId, [seatIds[0]]);
  expect(second.status).toBe(201);
  const seat = await pool.query("SELECT held_by_user_id FROM show_seats WHERE id = $1", [seatIds[0]]);
  expect(seat.rows[0].held_by_user_id).toBe(b.id);

  // A can hold again for this show: their old expired pending booking is marked EXPIRED first.
  const again = await hold(api, a, showId, [seatIds[1]]);
  expect(again.status).toBe(201);
  const old = await pool.query("SELECT status FROM bookings WHERE id = $1", [first.body.booking.id]);
  expect(old.rows[0].status).toBe("EXPIRED");
});

test("seat map shows HELD seats but never who holds them", async () => {
  const { showId, seatIds } = await seedShow();
  await hold(api, await createUser(), showId, [seatIds[0]]);
  const res = await api.get(`/api/shows/${showId}/seats`);
  const seat = res.body.seats.find((s) => s.id === seatIds[0]);
  expect(seat.status).toBe("HELD");
  expect(Object.keys(seat).sort()).toEqual(["category", "id", "number", "pricePaise", "row", "status"]);
});
