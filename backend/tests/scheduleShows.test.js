// Show scheduler (demo data): fills the next 7 days, only inserts, safe to run again or in parallel.
const { Pool } = require("pg");
const config = require("../src/config");
const { scheduleShows, SHOW_TIMES_IST, DAYS_AHEAD } = require("../src/jobs/scheduleShows");
const { startServer, resetDb, seedShow, createUser, hold, pool } = require("./helpers");

let server, api;
beforeAll(async () => ({ server, api } = await startServer()));
afterAll(async () => {
  server.close();
  await pool.end();
});
beforeEach(resetDb);

// Slots (per screen) still in the future: today + next 6 days × 3 times, IST = UTC+5:30 (no DST).
function futureSlots(now = Date.now()) {
  const IST_MS = 330 * 60 * 1000;
  const todayIst = new Date(now + IST_MS).toISOString().slice(0, 10);
  let count = 0;
  for (let d = 0; d < DAYS_AHEAD; d++) {
    for (const t of SHOW_TIMES_IST) {
      const [h, m] = t.split(":").map(Number);
      const utc = Date.parse(`${todayIst}T00:00:00Z`) + d * 86400000 + (h * 60 + m) * 60000 - IST_MS;
      if (utc > now) count++;
    }
  }
  return count;
}

// Noon IST today: the 10:00 slot is already past, 14:30 and 19:00 are not, whatever the real time is.
function noonIstToday() {
  const IST_MS = 330 * 60 * 1000;
  const todayIst = new Date(Date.now() + IST_MS).toISOString().slice(0, 10);
  return new Date(Date.parse(`${todayIst}T12:00:00Z`) - IST_MS);
}

test("creates 3 shows a day for 7 days, in the future only, with seats and prices", async () => {
  const { showId } = await seedShow({ seats: 20, startsInMinutes: 7 }); // an existing show (not at a slot time)
  const screen = await pool.query("SELECT screen_id FROM shows WHERE id = $1", [showId]);
  await pool.query("INSERT INTO seats (screen_id, row_label, seat_number, category) VALUES ($1, 'Z', 1, 'PREMIUM')", [
    screen.rows[0].screen_id,
  ]);

  const noon = noonIstToday();
  const expected = futureSlots(noon.getTime());
  expect(expected).toBe(DAYS_AHEAD * SHOW_TIMES_IST.length - 1); // today's 10:00 is skipped
  const result = await scheduleShows({ now: noon });
  expect(result.showsCreated).toBe(expected);
  expect(result.seatsCreated).toBe(expected * 21); // every seat of the screen, incl. the premium one

  const past = await pool.query("SELECT count(*)::int AS n FROM shows WHERE starts_at <= $1 AND id <> $2", [noon, showId]);
  expect(past.rows[0].n).toBe(0);
  const prices = await pool.query(
    `SELECT se.category, min(ss.price_paise) AS lo, max(ss.price_paise) AS hi
     FROM show_seats ss JOIN seats se ON se.id = ss.seat_id WHERE ss.show_id <> $1 GROUP BY se.category`,
    [showId]
  );
  const byCat = Object.fromEntries(prices.rows.map((r) => [r.category, [r.lo, r.hi]]));
  expect(byCat.REGULAR).toEqual([20000, 20000]);
  expect(byCat.PREMIUM).toEqual([35000, 35000]);
});

test("idempotent: a second run creates nothing, and two runs at the same moment don't duplicate", async () => {
  await seedShow();
  const first = await scheduleShows();
  expect((await scheduleShows()).showsCreated).toBe(0);

  await pool.query("DELETE FROM show_seats WHERE show_id IN (SELECT id FROM shows WHERE starts_at > NOW() + interval '3 days')");
  await pool.query("DELETE FROM shows WHERE starts_at > NOW() + interval '3 days'");
  // Two separate connections race (like two servers); UNIQUE(screen_id, starts_at) keeps one each.
  const other = new Pool({ connectionString: config.databaseUrl, max: 1 });
  const [a, b] = await Promise.all([scheduleShows(), scheduleShows({ client: other })]);
  await other.end();
  const total = await pool.query("SELECT count(*)::int AS n FROM shows");
  expect(total.rows[0].n).toBe(first.showsCreated + 1); // + the seedShow show; no duplicates
  expect(a.showsCreated + b.showsCreated).toBeGreaterThan(0);
});

test("never touches existing shows or bookings", async () => {
  const { showId, seatIds } = await seedShow();
  const booking = (await hold(api, await createUser(), showId, seatIds.slice(0, 2))).body.booking;
  const before = await pool.query("SELECT id, status, booking_id FROM show_seats WHERE show_id = $1 ORDER BY id", [showId]);

  await scheduleShows();

  const after = await pool.query("SELECT id, status, booking_id FROM show_seats WHERE show_id = $1 ORDER BY id", [showId]);
  expect(after.rows).toEqual(before.rows);
  const b = await pool.query("SELECT status FROM bookings WHERE id = $1", [booking.id]);
  expect(b.rows[0].status).toBe("PAYMENT_PENDING");
});
