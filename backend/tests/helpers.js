// Shared test helpers: a real HTTP server, a clean database, and minimal sample data.
const http = require("http");
const crypto = require("crypto");
const bcrypt = require("bcrypt");
const request = require("supertest");
const { createApp } = require("../src/app");
const { pool } = require("../src/db/pool");
const { signToken } = require("../src/middleware/auth");

// A real listening server, so many requests can truly run at the same time.
function startServer() {
  const server = http.createServer(createApp());
  return new Promise((resolve) => server.listen(0, () => resolve({ server, api: request(server) })));
}

async function resetDb() {
  await pool.query(`TRUNCATE users, movies, theatres, screens, seats, shows, show_seats, bookings,
                    booking_seats, payments, idempotency_keys, webhook_events RESTART IDENTITY CASCADE`);
}

// 1 movie, 1 theatre, 1 screen, `seats` seats (rows of 10), 1 show starting `startsInMinutes` from now.
// Returns the show id and its show_seat ids in ascending order.
async function seedShow({ seats = 20, startsInMinutes = 24 * 60, pricePaise = 20000 } = {}) {
  const movie = await pool.query(
    "INSERT INTO movies (title, duration_min, language, genre, rating) VALUES ('Test Movie', 120, 'English', 'Drama', 'U') RETURNING id"
  );
  const theatre = await pool.query("INSERT INTO theatres (name, city, address) VALUES ('Test Cinema', 'Pune', 'Test Road') RETURNING id");
  const screen = await pool.query("INSERT INTO screens (theatre_id, name) VALUES ($1, 'Screen 1') RETURNING id", [
    theatre.rows[0].id,
  ]);
  const screenId = screen.rows[0].id;
  for (let i = 0; i < seats; i++) {
    await pool.query("INSERT INTO seats (screen_id, row_label, seat_number, category) VALUES ($1, $2, $3, 'REGULAR')", [
      screenId,
      String.fromCharCode(65 + Math.floor(i / 10)),
      (i % 10) + 1,
    ]);
  }
  const show = await pool.query(
    "INSERT INTO shows (movie_id, screen_id, starts_at) VALUES ($1, $2, NOW() + make_interval(mins => $3)) RETURNING id",
    [movie.rows[0].id, screenId, startsInMinutes]
  );
  const showId = show.rows[0].id;
  await pool.query(
    `INSERT INTO show_seats (show_id, seat_id, price_paise)
     SELECT $1, id, $3 FROM seats WHERE screen_id = $2 ORDER BY id`,
    [showId, screenId, pricePaise]
  );
  const ids = await pool.query("SELECT id FROM show_seats WHERE show_id = $1 ORDER BY id", [showId]);
  return { showId, seatIds: ids.rows.map((r) => Number(r.id)) };
}

// Users are inserted directly (one bcrypt hash reused) so tests with 50 users stay fast.
let sharedHash;
async function createUser(name = "User") {
  sharedHash ??= await bcrypt.hash("password123", 4);
  const email = `${name.toLowerCase()}-${crypto.randomUUID()}@test.com`;
  const { rows } = await pool.query("INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3) RETURNING id", [
    name,
    email,
    sharedHash,
  ]);
  return { id: rows[0].id, email, token: signToken(rows[0].id) };
}

function hold(api, user, showId, seatIds, key = crypto.randomUUID()) {
  return api
    .post(`/api/shows/${showId}/holds`)
    .set("Authorization", `Bearer ${user.token}`)
    .set("Idempotency-Key", key)
    .send({ seatIds });
}

// Simulates a successful payment (stage 2 will do this via confirmBooking()).
async function markConfirmed(bookingId) {
  await pool.query(
    "UPDATE show_seats SET status = 'BOOKED', hold_expires_at = NULL WHERE booking_id = $1 AND status = 'HELD'",
    [bookingId]
  );
  await pool.query("UPDATE bookings SET status = 'CONFIRMED' WHERE id = $1", [bookingId]);
}

const shuffle = (arr) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

module.exports = { startServer, resetDb, seedShow, createUser, hold, markConfirmed, shuffle, pool };
