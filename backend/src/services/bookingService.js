// Bookings owned by a user. EVERY query here includes `user_id = $userId`, where userId
// comes from the JWT (req.user.id), never from the request. A booking that exists but
// belongs to someone else is indistinguishable from one that doesn't exist → 404 (D-009).
const db = require("../db/pool");
const { notFound } = require("../utils/errors");
const { isUuid } = require("../routes/schemas");

const BOOKING_SELECT = `
  SELECT b.id, b.status, b.amount_paise, b.expires_at, b.created_at, b.updated_at,
         sh.id AS show_id, sh.starts_at, m.title AS movie_title,
         t.name AS theatre_name, t.city, sc.name AS screen_name,
         COALESCE(json_agg(json_build_object(
           'id', bs.show_seat_id, 'row', se.row_label, 'number', se.seat_number,
           'category', se.category, 'pricePaise', bs.price_paise)
           ORDER BY se.row_label, se.seat_number) FILTER (WHERE bs.show_seat_id IS NOT NULL), '[]') AS seats
  FROM bookings b
  JOIN shows sh ON sh.id = b.show_id
  JOIN movies m ON m.id = sh.movie_id
  JOIN screens sc ON sc.id = sh.screen_id
  JOIN theatres t ON t.id = sc.theatre_id
  LEFT JOIN booking_seats bs ON bs.booking_id = b.id
  LEFT JOIN show_seats ss ON ss.id = bs.show_seat_id
  LEFT JOIN seats se ON se.id = ss.seat_id`;

const GROUP_BY = "GROUP BY b.id, sh.id, m.title, t.name, t.city, sc.name";

function toBooking(r) {
  return {
    id: r.id,
    status: r.status,
    amountPaise: r.amount_paise,
    // A hold's deadline matters only while payment is pending.
    expiresAt: r.status === "PAYMENT_PENDING" ? r.expires_at : null,
    createdAt: r.created_at,
    show: {
      id: r.show_id,
      startsAt: r.starts_at,
      movieTitle: r.movie_title,
      theatre: r.theatre_name,
      city: r.city,
      screen: r.screen_name,
    },
    seats: r.seats,
  };
}

async function getBookingForUser(userId, bookingId) {
  if (!isUuid(bookingId)) throw notFound("Booking not found"); // malformed id looks like "not found"
  const { rows } = await db.query(`${BOOKING_SELECT} WHERE b.id = $1 AND b.user_id = $2 ${GROUP_BY}`, [
    bookingId,
    userId,
  ]);
  if (!rows[0]) throw notFound("Booking not found");
  return toBooking(rows[0]);
}

async function listBookingsForUser(userId) {
  const { rows } = await db.query(`${BOOKING_SELECT} WHERE b.user_id = $1 ${GROUP_BY} ORDER BY b.created_at DESC`, [
    userId,
  ]);
  return rows.map(toBooking);
}

module.exports = { getBookingForUser, listBookingsForUser };
