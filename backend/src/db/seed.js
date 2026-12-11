// Seed script: wipes the database and fills it with sample data (dummy movies/theatres).
// Run: npm run seed   (refuses to run in production)
//
// Creates: 5 movies, 3 theatres in 2 cities, 2 screens each (120 seats per screen),
// shows for today + next 2 days at 10:00, 14:30, 19:00 IST, and a demo user.
// show_seats rows are generated with ONE set-based INSERT ... SELECT (shows × seats),
// which is far faster than inserting thousands of rows one by one from Node.
const bcrypt = require("bcrypt");
const config = require("../config");
const { pool, withTransaction } = require("./pool");

// Test account for local development / Postman (not a real person, not a real password).
const DEMO_USER = { name: "Demo User", email: "demo@example.com", password: "demo12345" };

const MOVIES = [
  ["The Last Monsoon", 142, "Hindi", "Drama", "UA"],
  ["Orbit Nine", 128, "English", "Sci-Fi", "UA"],
  ["Kaal Bhairav Returns", 155, "Marathi", "Action", "A"],
  ["Paper Boats", 110, "English", "Family", "U"],
  ["Silent Frequency", 121, "Tamil", "Thriller", "UA"],
];

const THEATRES = [
  ["Galaxy Cinemas", "Pune", "FC Road, Shivajinagar"],
  ["Riverside Multiplex", "Pune", "Kalyani Nagar"],
  ["Harbour Screens", "Mumbai", "Lower Parel"],
];

const ROWS = "ABCDEFGHIJ".split(""); // 10 rows × 12 seats = 120 seats per screen
const SEATS_PER_ROW = 12;
const PREMIUM_ROWS = new Set(["I", "J"]); // back rows are premium
const PRICE_PAISE = { REGULAR: 20000, PREMIUM: 35000 }; // ₹200, ₹350
const SHOW_TIMES_IST = ["10:00", "14:30", "19:00"];
const DAYS = 3;

async function seed() {
  if (config.env === "production") throw new Error("Refusing to seed a production database");

  await withTransaction(async (c) => {
    await c.query(`TRUNCATE users, movies, theatres, screens, seats, shows, show_seats,
                   bookings, booking_seats, payments, idempotency_keys, webhook_events
                   RESTART IDENTITY CASCADE`);

    const hash = await bcrypt.hash(DEMO_USER.password, 10);
    await c.query("INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3)", [
      DEMO_USER.name,
      DEMO_USER.email,
      hash,
    ]);

    const movieIds = [];
    for (const [title, duration, language, genre, rating] of MOVIES) {
      const { rows } = await c.query(
        `INSERT INTO movies (title, duration_min, language, genre, rating)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [title, duration, language, genre, rating]
      );
      movieIds.push(rows[0].id);
    }

    const screenIds = [];
    for (const [name, city, address] of THEATRES) {
      const { rows } = await c.query(
        "INSERT INTO theatres (name, city, address) VALUES ($1, $2, $3) RETURNING id",
        [name, city, address]
      );
      for (const screenName of ["Screen 1", "Screen 2"]) {
        const s = await c.query("INSERT INTO screens (theatre_id, name) VALUES ($1, $2) RETURNING id", [
          rows[0].id,
          screenName,
        ]);
        screenIds.push(s.rows[0].id);
      }
    }

    // Physical seats for every screen, in one INSERT using arrays + unnest.
    for (const screenId of screenIds) {
      const rowLabels = [];
      const numbers = [];
      const categories = [];
      for (const row of ROWS) {
        for (let n = 1; n <= SEATS_PER_ROW; n++) {
          rowLabels.push(row);
          numbers.push(n);
          categories.push(PREMIUM_ROWS.has(row) ? "PREMIUM" : "REGULAR");
        }
      }
      await c.query(
        `INSERT INTO seats (screen_id, row_label, seat_number, category)
         SELECT $1, * FROM unnest($2::text[], $3::int[], $4::text[])`,
        [screenId, rowLabels, numbers, categories]
      );
    }

    // Shows: each screen runs 3 shows a day; movies rotate across screens and slots.
    // Times are built in IST, then stored as UTC timestamptz (D-012).
    let i = 0;
    for (let day = 0; day < DAYS; day++) {
      for (const time of SHOW_TIMES_IST) {
        for (const screenId of screenIds) {
          const movieId = movieIds[i++ % movieIds.length];
          await c.query(
            `INSERT INTO shows (movie_id, screen_id, starts_at)
             VALUES ($1, $2, ((NOW() AT TIME ZONE 'Asia/Kolkata')::date + $3::int + $4::time)
                             AT TIME ZONE 'Asia/Kolkata')`,
            [movieId, screenId, day, time]
          );
        }
      }
    }

    // One show_seats row per (show, seat of that show's screen) — set-based.
    await c.query(
      `INSERT INTO show_seats (show_id, seat_id, price_paise)
       SELECT sh.id, se.id,
              CASE se.category WHEN 'PREMIUM' THEN $1::int ELSE $2::int END
       FROM shows sh
       JOIN seats se ON se.screen_id = sh.screen_id
       ORDER BY sh.id, se.id`,
      [PRICE_PAISE.PREMIUM, PRICE_PAISE.REGULAR]
    );
  });

  const counts = await pool.query(`SELECT
      (SELECT count(*) FROM movies) AS movies, (SELECT count(*) FROM theatres) AS theatres,
      (SELECT count(*) FROM screens) AS screens, (SELECT count(*) FROM seats) AS seats,
      (SELECT count(*) FROM shows) AS shows, (SELECT count(*) FROM show_seats) AS show_seats`);
  console.log("Seeded:", counts.rows[0]);
  console.log(`Demo login: ${DEMO_USER.email} / ${DEMO_USER.password}`);
}

// Everything cached in Redis now describes rows that no longer exist: drop it all.
async function clearCache() {
  const { invalidatePattern } = require("./cache");
  const { closeRedis, waitForRedis } = require("./redis");
  // A fresh script has no connection yet: without this wait the clear silently does nothing
  // and servers keep serving the old cached catalog until TTLs expire.
  await waitForRedis();
  const n = await invalidatePattern("*");
  await closeRedis();
  if (n) console.log(`Cleared ${n} cached keys`);
}

if (require.main === module) {
  seed()
    .then(clearCache)
    .then(() => pool.end())
    .catch(async (err) => {
      console.error(err);
      await pool.end();
      process.exit(1);
    });
}

module.exports = { seed, clearCache };
