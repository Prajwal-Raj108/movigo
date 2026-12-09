// Ownership (IDOR), release and cancel.
const crypto = require("crypto");
const { startServer, resetDb, seedShow, createUser, hold, markConfirmed, pool } = require("./helpers");

let server, api;
beforeAll(async () => ({ server, api } = await startServer()));
afterAll(async () => {
  server.close();
  await pool.end();
});
beforeEach(resetDb);

const as = (user) => ({ Authorization: `Bearer ${user.token}` });

describe("IDOR: other people's bookings look exactly like bookings that don't exist", () => {
  test.each([
    ["GET", (id) => `/api/bookings/${id}`],
    ["DELETE", (id) => `/api/bookings/${id}/hold`],
    ["POST", (id) => `/api/bookings/${id}/cancel`],
  ])("%s", async (method, path) => {
    const { showId, seatIds } = await seedShow();
    const owner = await createUser("owner");
    const attacker = await createUser("attacker");
    const booking = (await hold(api, owner, showId, [seatIds[0]])).body.booking;

    const send = (p) => api[method.toLowerCase()](p).set(as(attacker));
    const theirs = await send(path(booking.id));
    const random = await send(path(crypto.randomUUID()));
    const malformed = await send(path("12345"));

    expect(theirs.status).toBe(404);
    expect(theirs.body).toEqual(random.body); // identical → can't tell "exists" from "doesn't"
    expect(malformed.status).toBe(404);
    // and nothing changed
    const row = await pool.query("SELECT status FROM bookings WHERE id = $1", [booking.id]);
    expect(row.rows[0].status).toBe("PAYMENT_PENDING");
  });

  test("my bookings lists only mine", async () => {
    const { showId, seatIds } = await seedShow();
    const a = await createUser("a");
    const b = await createUser("b");
    await hold(api, a, showId, [seatIds[0]]);
    await hold(api, b, showId, [seatIds[1]]);
    const res = await api.get("/api/bookings").set(as(a));
    expect(res.body.bookings).toHaveLength(1);
    expect(res.body.bookings[0].seats[0].id).toBe(seatIds[0]);
    // No Razorpay order yet → no payment status; movie id is included for the UI.
    expect(res.body.bookings[0].paymentStatus).toBeNull();
    expect(typeof res.body.bookings[0].show.movieId).toBe("number");
  });
});

test("GET /api/cities lists cities that have theatres", async () => {
  await seedShow();
  const res = await api.get("/api/cities");
  expect(res.status).toBe(200);
  expect(res.body.cities).toEqual(["Pune"]);
});

test("release: seats become AVAILABLE, booking CANCELLED, second release rejected", async () => {
  const { showId, seatIds } = await seedShow();
  const user = await createUser();
  const booking = (await hold(api, user, showId, seatIds.slice(0, 2))).body.booking;

  const res = await api.delete(`/api/bookings/${booking.id}/hold`).set(as(user));
  expect(res.status).toBe(200);
  expect(res.body.booking.status).toBe("CANCELLED");
  const seats = await pool.query("SELECT status FROM show_seats WHERE id = ANY($1)", [seatIds.slice(0, 2)]);
  seats.rows.forEach((s) => expect(s.status).toBe("AVAILABLE"));

  const again = await api.delete(`/api/bookings/${booking.id}/hold`).set(as(user));
  expect(again.status).toBe(409);
  expect(again.body.error.code).toBe("INVALID_STATE");
});

test("release after the hold expired and the seat was re-taken does not free the new holder's seat", async () => {
  const { showId, seatIds } = await seedShow();
  const a = await createUser("a");
  const b = await createUser("b");
  const old = (await hold(api, a, showId, [seatIds[0]])).body.booking;
  await pool.query("UPDATE show_seats SET hold_expires_at = NOW() - interval '1 second' WHERE id = $1", [seatIds[0]]);
  await pool.query("UPDATE bookings SET expires_at = NOW() - interval '1 second' WHERE id = $1", [old.id]);
  expect((await hold(api, b, showId, [seatIds[0]])).status).toBe(201);

  const res = await api.delete(`/api/bookings/${old.id}/hold`).set(as(a));
  expect(res.body.booking.status).toBe("EXPIRED");
  const seat = await pool.query("SELECT status, held_by_user_id FROM show_seats WHERE id = $1", [seatIds[0]]);
  expect(seat.rows[0]).toEqual({ status: "HELD", held_by_user_id: b.id });
});

test("cancel: only CONFIRMED bookings, frees seats", async () => {
  const { showId, seatIds } = await seedShow();
  const user = await createUser();
  const booking = (await hold(api, user, showId, [seatIds[0]])).body.booking;

  const pending = await api.post(`/api/bookings/${booking.id}/cancel`).set(as(user));
  expect(pending.status).toBe(409);

  await markConfirmed(booking.id);
  const res = await api.post(`/api/bookings/${booking.id}/cancel`).set(as(user));
  expect(res.status).toBe(200);
  expect(res.body.booking.status).toBe("CANCELLED");
  const seat = await pool.query("SELECT status FROM show_seats WHERE id = $1", [seatIds[0]]);
  expect(seat.rows[0].status).toBe("AVAILABLE");
});

test("cancel is refused less than 60 minutes before the show", async () => {
  const { showId, seatIds } = await seedShow({ startsInMinutes: 30 });
  const user = await createUser();
  const booking = (await hold(api, user, showId, [seatIds[0]])).body.booking;
  await markConfirmed(booking.id);
  const res = await api.post(`/api/bookings/${booking.id}/cancel`).set(as(user));
  expect(res.status).toBe(422);
  expect(res.body.error.code).toBe("CANCELLATION_CLOSED");
});
