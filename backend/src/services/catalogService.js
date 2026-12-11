// Read-only catalog: movies, shows, seat map. Public (no login needed).
const db = require("../db/pool");
const { notFound } = require("../utils/errors");
const { seatIsAvailable, effectiveStatusAt } = require("../utils/availability");
const { cached } = require("../db/cache");

// Cache lifetimes (seconds). Catalog data only; see concepts §40 for the reasoning.
const TTL = { catalog: 600, showtimes: 30, seatMap: 60 };

const movieRow = (m) => ({
  id: m.id,
  title: m.title,
  durationMin: m.duration_min,
  language: m.language,
  genre: m.genre,
  rating: m.rating,
  posterUrl: m.poster_url,
});

async function listMovies() {
  return cached("movies", TTL.catalog, async () => {
    const { rows } = await db.query("SELECT * FROM movies ORDER BY title");
    return rows.map(movieRow);
  });
}

async function getMovie(movieId) {
  return cached(`movie:${movieId}`, TTL.catalog, async () => {
    const { rows } = await db.query("SELECT * FROM movies WHERE id = $1", [movieId]);
    if (!rows[0]) throw notFound("Movie not found"); // errors are never cached
    return movieRow(rows[0]);
  });
}

// Upcoming shows of a movie. `date` (YYYY-MM-DD) is an IST calendar day; we convert its
// start and end to UTC instants in SQL so the index on (movie_id, starts_at) can be used.
// "Seats left" here may be up to 30 s old: it's only a hint; the seat map is exact.
async function listShowsForMovie(movieId, { date, city }) {
  await getMovie(movieId); // 404 if the movie doesn't exist
  const key = `shows:${movieId}:${city ? city.toLowerCase() : "*"}:${date ?? "*"}`;
  return cached(key, TTL.showtimes, () => loadShowsForMovie(movieId, { date, city }));
}

async function loadShowsForMovie(movieId, { date, city }) {
  const { rows } = await db.query(
    `SELECT sh.id, sh.starts_at, t.id AS theatre_id, t.name AS theatre_name, t.city,
            sc.id AS screen_id, sc.name AS screen_name,
            (SELECT count(*) FROM show_seats ss
              WHERE ss.show_id = sh.id AND ${seatIsAvailable("ss")})::int AS available_seats
     FROM shows sh
     JOIN screens sc ON sc.id = sh.screen_id
     JOIN theatres t ON t.id = sc.theatre_id
     WHERE sh.movie_id = $1
       AND sh.starts_at > NOW()
       AND ($2::date IS NULL OR (sh.starts_at >= ($2::date::timestamp AT TIME ZONE 'Asia/Kolkata')
                             AND sh.starts_at <  (($2::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')))
       AND ($3::text IS NULL OR lower(t.city) = lower($3))
     ORDER BY sh.starts_at, t.name, sc.name`,
    [movieId, date ?? null, city ?? null]
  );
  return rows.map((r) => ({
    id: r.id,
    startsAt: r.starts_at,
    theatre: { id: r.theatre_id, name: r.theatre_name, city: r.city },
    screen: { id: r.screen_id, name: r.screen_name },
    availableSeats: r.available_seats,
  }));
}

async function getShow(showId) {
  return cached(`show:${showId}`, TTL.catalog, () => loadShow(showId));
}

async function loadShow(showId) {
  const { rows } = await db.query(
    `SELECT sh.id, sh.starts_at, m.*, m.id AS movie_id,
            t.id AS theatre_id, t.name AS theatre_name, t.city, t.address,
            sc.id AS screen_id, sc.name AS screen_name
     FROM shows sh
     JOIN movies m ON m.id = sh.movie_id
     JOIN screens sc ON sc.id = sh.screen_id
     JOIN theatres t ON t.id = sc.theatre_id
     WHERE sh.id = $1`,
    [showId]
  );
  const r = rows[0];
  if (!r) throw notFound("Show not found");
  return {
    id: showId,
    startsAt: r.starts_at,
    movie: movieRow({ ...r, id: r.movie_id }),
    theatre: { id: r.theatre_id, name: r.theatre_name, city: r.city, address: r.address },
    screen: { id: r.screen_id, name: r.screen_name },
  };
}

// Seat map: a SNAPSHOT of seat statuses at this moment, with the lazy-expiry rule applied.
// It may be stale a second later — the atomic hold is the final authority (D-004).
// Who holds a seat is never exposed.
async function getSeatMap(showId) {
  // The cache stores RAW statuses + hold deadlines; the lazy-expiry rule is applied on every
  // read, so an expired hold shows as AVAILABLE even if the cached copy says HELD.
  const seats = await cached(`seatmap:${showId}`, TTL.seatMap, () => loadSeatMap(showId));
  const now = Date.now();
  return seats.map(({ holdExpiresAt, status, ...seat }) => ({ ...seat, status: effectiveStatusAt(status, holdExpiresAt, now) }));
}

async function loadSeatMap(showId) {
  const show = await db.query("SELECT id FROM shows WHERE id = $1", [showId]);
  if (!show.rows[0]) throw notFound("Show not found");
  const { rows } = await db.query(
    `SELECT ss.id, se.row_label, se.seat_number, se.category, ss.price_paise, ss.status, ss.hold_expires_at
     FROM show_seats ss
     JOIN seats se ON se.id = ss.seat_id
     WHERE ss.show_id = $1
     ORDER BY se.row_label, se.seat_number`,
    [showId]
  );
  return rows.map((r) => ({
    id: Number(r.id), // show_seat id — what the client sends back when holding
    row: r.row_label,
    number: r.seat_number,
    category: r.category,
    pricePaise: r.price_paise,
    status: r.status,
    holdExpiresAt: r.hold_expires_at, // never sent to clients; used for the lazy rule above
  }));
}

// Cities that have at least one theatre (for the city picker).
async function listCities() {
  return cached("cities", TTL.catalog, async () => {
    const { rows } = await db.query("SELECT DISTINCT city FROM theatres ORDER BY city");
    return rows.map((r) => r.city);
  });
}

module.exports = { listCities, listMovies, getMovie, listShowsForMovie, getShow, getSeatMap };
