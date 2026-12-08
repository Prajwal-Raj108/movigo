// ⭐ The heart of the project: holding seats safely under concurrency.
//
// Guarantees (see docs/edge-cases.md #1–#3):
//   1. No double booking  → each seat is taken with ONE conditional atomic UPDATE (D-003)
//   2. All or none        → all seats in ONE transaction; any failure → ROLLBACK (D-005)
//   3. No deadlocks       → seats are always locked in ascending id order (D-006)
//   4. Expired holds      → treated as available via the shared lazy-expiry rule (D-007)
//   5. One pending hold per user per show → partial UNIQUE index (D-026)
const config = require("../config");
const { withTransaction } = require("../db/pool");
const { seatIsAvailable } = require("../utils/availability");
const { badRequest, notFound, conflict, unprocessable } = require("../utils/errors");
const bookingService = require("./bookingService");

async function holdSeats({ userId, showId, seatIds }) {
  // Sort numerically, regardless of the order the user clicked. THIS is the deadlock fix:
  // everyone locks seats in the same (ascending) order, so no circular wait can form.
  const sortedIds = [...new Set(seatIds)].sort((a, b) => a - b);
  if (sortedIds.length !== seatIds.length) throw badRequest("DUPLICATE_SEATS", "The same seat was sent twice");
  if (sortedIds.length > config.booking.maxSeats) {
    throw unprocessable("TOO_MANY_SEATS", `You can hold at most ${config.booking.maxSeats} seats`);
  }

  const bookingId = await withTransaction(async (c) => {
    const show = await c.query("SELECT starts_at <= NOW() AS started FROM shows WHERE id = $1", [showId]);
    if (!show.rows[0]) throw notFound("Show not found");
    if (show.rows[0].started) throw unprocessable("SHOW_STARTED", "This show has already started");

    // Every seat id must belong to this show (otherwise a client could hold seats of
    // another show through this show's URL). Plain read — ids never change, no lock needed.
    const own = await c.query("SELECT count(*)::int AS n FROM show_seats WHERE show_id = $1 AND id = ANY($2::bigint[])", [
      showId,
      sortedIds,
    ]);
    if (own.rows[0].n !== sortedIds.length) throw badRequest("INVALID_SEATS", "Some seats do not belong to this show");

    // If this user's previous hold for this show has expired, mark it EXPIRED now (lazy),
    // so the "one pending hold per user per show" index lets them hold again.
    await c.query(
      `UPDATE bookings SET status = 'EXPIRED'
       WHERE user_id = $1 AND show_id = $2 AND status = 'PAYMENT_PENDING' AND expires_at < NOW()`,
      [userId, showId]
    );

    // Create the booking FIRST (before locking any seat). If the same user races with
    // themselves (two tabs), the partial UNIQUE index rejects the second INSERT here.
    let booking;
    try {
      const res = await c.query(
        `INSERT INTO bookings (user_id, show_id, status, amount_paise, expires_at)
         VALUES ($1, $2, 'PAYMENT_PENDING', 0, NOW() + make_interval(mins => $3))
         RETURNING id, expires_at`,
        [userId, showId, config.booking.holdMinutes]
      );
      booking = res.rows[0];
    } catch (err) {
      if (err.code === "23505" && err.constraint === "bookings_one_pending_per_user_show") {
        throw conflict("ACTIVE_HOLD_EXISTS", "You already have seats on hold for this show. Pay or release them first.");
      }
      throw err;
    }

    // Hold each seat with ONE atomic statement: check (WHERE) + change (SET) together.
    // Postgres locks the row while updating it; a concurrent request for the same seat
    // waits, then re-checks the WHERE against the committed row → 0 rows → "taken".
    let totalPaise = 0;
    const prices = [];
    for (const seatId of sortedIds) {
      const res = await c.query(
        `UPDATE show_seats ss
         SET status = 'HELD', held_by_user_id = $1, booking_id = $2, hold_expires_at = $3
         WHERE ss.id = $4 AND ss.show_id = $5 AND ${seatIsAvailable("ss")}
         RETURNING price_paise`,
        [userId, booking.id, booking.expires_at, seatId, showId]
      );
      if (res.rowCount === 0) {
        // Throwing makes withTransaction ROLLBACK: every seat held so far is released
        // and the booking row disappears. All or none.
        throw conflict("SEATS_TAKEN", "Some seats were taken, please reselect", { seatId });
      }
      totalPaise += res.rows[0].price_paise;
      prices.push(res.rows[0].price_paise);
    }

    // Record which seats this booking holds (with the price at this moment) and the total.
    // The amount is computed HERE from seat prices — never sent by the client.
    await c.query(
      `INSERT INTO booking_seats (booking_id, show_seat_id, price_paise)
       SELECT $1, * FROM unnest($2::bigint[], $3::int[])`,
      [booking.id, sortedIds, prices]
    );
    await c.query("UPDATE bookings SET amount_paise = $2 WHERE id = $1", [booking.id, totalPaise]);
    return booking.id;
  });

  return bookingService.getBookingForUser(userId, bookingId);
}

module.exports = { holdSeats };
