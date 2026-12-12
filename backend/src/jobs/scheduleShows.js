// Show scheduler (demo data): keeps sample shows available for the next 7 days.
//
// Why: the seed creates shows for a few days only; after that the app would show "no shows".
// Real theatres would add shows through an admin panel (out of scope), so for this demo a job
// does it: every screen gets 3 shows a day (10:00, 14:30, 19:00 IST), movies rotating.
//
// Safe to run any number of times, on any number of servers, at the same moment:
//   - it only INSERTS, never updates or deletes (bookings are never touched);
//   - UNIQUE (screen_id, starts_at) + ON CONFLICT DO NOTHING → a slot that already has a show is
//     skipped, so running twice = running once (idempotent), even when two runs race;
//   - slots already in the past are skipped.
// The movie for a slot is computed from the date, slot and screen (not from "what ran before"),
// so every run picks the same movie for the same slot.
//
// Turn off with AUTO_SCHEDULE_SHOWS=false (a real deployment with real show data).
const cron = require("node-cron");
const db = require("../db/pool");
const logger = require("../utils/logger");

const SHOW_TIMES_IST = ["10:00", "14:30", "19:00"];
const PRICE_PAISE = { REGULAR: 20000, PREMIUM: 35000 }; // ₹200, ₹350
const DAYS_AHEAD = 7;

/**
 * Creates the missing shows for today + the next (days - 1) days, with their show_seats.
 * `client` lets the seed run it inside its own transaction. Returns { showsCreated }.
 */
// `now` exists for tests (pretend it's noon, so this morning's slot is in the past).
async function scheduleShows({ days = DAYS_AHEAD, client = db, now = null } = {}) {
  // One statement, so the new shows and their seats are created together (atomic).
  // 1. movies / screens get a 0-based position (order by id) to rotate over.
  // 2. slots = every (day, time) in IST; starts_at stored in UTC (D-012).
  // 3. INSERT shows … ON CONFLICT DO NOTHING RETURNING only the shows really created.
  // 4. INSERT one show_seats row per seat of each new show's screen.
  const { rows } = await client.query(
    `WITH m AS (
       SELECT id, row_number() OVER (ORDER BY id) - 1 AS pos, count(*) OVER () AS n FROM movies
     ),
     s AS (
       SELECT id, row_number() OVER (ORDER BY id) - 1 AS pos, count(*) OVER () AS n FROM screens
     ),
     slots AS (
       SELECT (COALESCE($5::timestamptz, NOW()) AT TIME ZONE 'Asia/Kolkata')::date + d AS day, t, ti - 1 AS slot
       FROM generate_series(0, $1::int - 1) AS d,
            unnest($2::time[]) WITH ORDINALITY AS x(t, ti)
     ),
     candidates AS (
       SELECT s.id AS screen_id,
              (sl.day + sl.t) AT TIME ZONE 'Asia/Kolkata' AS starts_at,
              -- rotation: same answer on every run for the same day/slot/screen
              ((sl.day - DATE '2000-01-01') * cardinality($2::time[]) * s.n + sl.slot * s.n + s.pos) AS k
       FROM slots sl CROSS JOIN s
     ),
     new_shows AS (
       INSERT INTO shows (movie_id, screen_id, starts_at)
       SELECT m.id, c.screen_id, c.starts_at
       FROM candidates c JOIN m ON m.pos = c.k % m.n
       WHERE c.starts_at > COALESCE($5::timestamptz, NOW())
       ORDER BY c.starts_at, c.screen_id
       ON CONFLICT (screen_id, starts_at) DO NOTHING
       RETURNING id, screen_id
     ),
     new_seats AS (
       INSERT INTO show_seats (show_id, seat_id, price_paise)
       SELECT ns.id, se.id, CASE se.category WHEN 'PREMIUM' THEN $3::int ELSE $4::int END
       FROM new_shows ns JOIN seats se ON se.screen_id = ns.screen_id
       ORDER BY ns.id, se.id
       RETURNING show_id
     )
     SELECT (SELECT count(*) FROM new_shows)::int AS shows_created,
            (SELECT count(*) FROM new_seats)::int AS seats_created`,
    [days, SHOW_TIMES_IST, PRICE_PAISE.PREMIUM, PRICE_PAISE.REGULAR, now]
  );
  // New shows need no cache clearing: showtime lists are cached for 30 s only, so they
  // appear within half a minute; nothing cached refers to a show that didn't exist.
  return { showsCreated: rows[0].shows_created, seatsCreated: rows[0].seats_created };
}

async function runAndLog() {
  try {
    const result = await scheduleShows();
    if (result.showsCreated) logger.info(result, "scheduleShows job");
  } catch (err) {
    logger.error({ err }, "scheduleShows job failed");
  }
}

/** Runs once now (fills any gap after downtime), then every hour at minute 5. */
function startScheduleShowsJob() {
  runAndLog();
  return cron.schedule("0 5 * * * *", runAndLog);
}

module.exports = { scheduleShows, startScheduleShowsJob, SHOW_TIMES_IST, PRICE_PAISE, DAYS_AHEAD };
