// Bookings owned by a user. EVERY query here includes `user_id = $userId`, where userId
// comes from the JWT (req.user.id), never from the request. A booking that exists but
// belongs to someone else is indistinguishable from one that doesn't exist → 404 (D-009).
const config = require("../config");
const db = require("../db/pool");
const { withTransaction } = require("../db/pool");
const { notFound, conflict, unprocessable } = require("../utils/errors");
const { assertBookingTransition } = require("../utils/stateMachine");
const { isUuid } = require("../routes/schemas");

const BOOKING_SELECT = `
  SELECT b.id, b.status, b.amount_paise, b.expires_at, b.created_at, b.updated_at,
         sh.id AS show_id, sh.starts_at, m.id AS movie_id, m.title AS movie_title,
         p.status AS payment_status,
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
  LEFT JOIN seats se ON se.id = ss.seat_id
  LEFT JOIN payments p ON p.booking_id = b.id`;

const GROUP_BY = "GROUP BY b.id, sh.id, m.id, m.title, t.name, t.city, sc.name, p.status";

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
      movieId: r.movie_id,
      movieTitle: r.movie_title,
      theatre: r.theatre_name,
      city: r.city,
      screen: r.screen_name,
    },
    seats: r.seats,
    // Payment status (CREATED, CAPTURED, FAILED, REFUND_PENDING, REFUNDED) or null when no
    // Razorpay order exists yet. Lets the UI show "refund in progress" vs "refunded".
    paymentStatus: r.payment_status ?? null,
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

// Frees all seats of a booking that are currently in `fromStatus`.
// The inner SELECT ... ORDER BY id FOR UPDATE locks the seat rows in ascending id order —
// the same order holds use — so this can never deadlock with a concurrent hold (D-034).
// Seats whose expired hold was already re-taken by someone else have a different
// booking_id and are not touched.
async function freeSeatsOfBooking(client, bookingId, fromStatus) {
  await client.query(
    `UPDATE show_seats
     SET status = 'AVAILABLE', held_by_user_id = NULL, booking_id = NULL, hold_expires_at = NULL
     WHERE id IN (SELECT id FROM show_seats
                  WHERE booking_id = $1 AND status = $2
                  ORDER BY id FOR UPDATE)`,
    [bookingId, fromStatus]
  );
}

// Locks the user's booking row (FOR UPDATE) so its status can't change until we commit.
// Returns undefined if it doesn't exist OR isn't this user's — the caller answers 404 for both.
async function lockOwnBooking(client, userId, bookingId) {
  if (!isUuid(bookingId)) return undefined;
  const { rows } = await client.query(
    `SELECT b.status, b.expires_at < NOW() AS hold_expired,
            sh.starts_at - NOW() < make_interval(mins => $3) AS too_late_to_cancel
     FROM bookings b JOIN shows sh ON sh.id = b.show_id
     WHERE b.id = $1 AND b.user_id = $2
     FOR UPDATE OF b`,
    [bookingId, userId, config.booking.cancellationCutoffMinutes]
  );
  return rows[0];
}

// DELETE /api/bookings/:id/hold — user gives up seats before paying.
async function releaseHold(userId, bookingId) {
  await withTransaction(async (c) => {
    const booking = await lockOwnBooking(c, userId, bookingId);
    if (!booking) throw notFound("Booking not found");
    // An already-expired hold is recorded as EXPIRED; otherwise CANCELLED (released by user).
    const next = booking.hold_expired ? "EXPIRED" : "CANCELLED";
    assertBookingTransition(booking.status, next);
    await c.query("UPDATE bookings SET status = $2 WHERE id = $1", [bookingId, next]);
    await freeSeatsOfBooking(c, bookingId, "HELD");
  });
  return getBookingForUser(userId, bookingId);
}

// POST /api/bookings/:id/cancel — cancel a CONFIRMED booking (refund comes in stage 2).
async function cancelBooking(userId, bookingId) {
  const refundRowId = await withTransaction(async (c) => {
    const booking = await lockOwnBooking(c, userId, bookingId);
    if (!booking) throw notFound("Booking not found");
    assertBookingTransition(booking.status, "CANCELLED");
    if (booking.status !== "CONFIRMED") {
      throw conflict("INVALID_STATE", "Only confirmed bookings can be cancelled; release a pending hold instead");
    }
    if (booking.too_late_to_cancel) {
      throw unprocessable(
        "CANCELLATION_CLOSED",
        `Bookings can be cancelled until ${config.booking.cancellationCutoffMinutes} minutes before the show`
      );
    }
    await c.query("UPDATE bookings SET status = 'CANCELLED' WHERE id = $1", [bookingId]);
    await freeSeatsOfBooking(c, bookingId, "BOOKED");
    // Full refund (D-021). The decision is stored in this same transaction (REFUND_PENDING),
    // the Razorpay call happens after COMMIT (D-042, D-045).
    const pay = await c.query(
      `UPDATE payments SET status = 'REFUND_PENDING'
       WHERE booking_id = $1 AND status = 'CAPTURED' RETURNING id`,
      [bookingId]
    );
    return pay.rows[0]?.id;
  });
  if (refundRowId) await require("./refundService").processRefund(refundRowId);
  return getBookingForUser(userId, bookingId);
}

module.exports = { getBookingForUser, listBookingsForUser, releaseHold, cancelBooking, freeSeatsOfBooking };
