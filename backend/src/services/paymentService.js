// Payments: create the Razorpay order, and confirm a booking once money has arrived.
//
// Two ways we learn a payment succeeded (both implemented, D-010):
//   - browser path: checkout popup → our frontend → POST /api/payments/verify
//   - webhook path: Razorpay's servers → POST /api/webhooks/razorpay
// Both end in the SAME function, confirmBooking(), which is idempotent: whichever arrives
// first does the work, the second sees it's done and changes nothing.
const config = require("../config");
const db = require("../db/pool");
const { withTransaction } = require("../db/pool");
const gateway = require("./razorpayGateway");
const { processRefund } = require("./refundService");
const { freeSeatsOfBooking, getBookingForUser } = require("./bookingService");
const { seatIsAvailable } = require("../utils/availability");
const { assertBookingTransition } = require("../utils/stateMachine");
const { verifyPaymentSignature } = require("../utils/signatures");
const { badRequest, notFound, conflict } = require("../utils/errors");
const { isUuid } = require("../routes/schemas");
const logger = require("../utils/logger");

// ---------------------------------------------------------------------------------------
// 1. Create (or reuse) the Razorpay order for a booking
// ---------------------------------------------------------------------------------------
async function createPaymentOrder(userId, bookingId) {
  if (!isUuid(bookingId)) throw notFound("Booking not found");
  const { rows } = await db.query(
    `SELECT b.status, b.amount_paise, b.expires_at, b.expires_at <= NOW() AS hold_expired,
            p.razorpay_order_id
     FROM bookings b LEFT JOIN payments p ON p.booking_id = b.id
     WHERE b.id = $1 AND b.user_id = $2`,
    [bookingId, userId]
  );
  const b = rows[0];
  if (!b) throw notFound("Booking not found");
  if (b.status !== "PAYMENT_PENDING") {
    throw conflict("INVALID_STATE", `Booking is ${b.status}; only a pending booking can be paid`);
  }
  if (b.hold_expired) throw conflict("HOLD_EXPIRED", "Your hold has expired, please select seats again");

  let orderId = b.razorpay_order_id;
  if (!orderId) {
    // The amount comes from OUR database (computed from seat prices when holding) — the
    // browser never sends a price (D-011, payments.md "amount on the server").
    // The Razorpay call happens OUTSIDE any transaction: never hold DB locks while waiting
    // on the network.
    const order = await gateway.createOrder({
      amountPaise: b.amount_paise,
      receipt: bookingId,
      notes: { bookingId },
    });
    if (order.amount !== b.amount_paise) throw new Error("Razorpay order amount mismatch");

    // Save the order id BEFORE the user pays: it's the thread that connects every later
    // Razorpay message back to this booking. UNIQUE(booking_id): if two tabs raced here,
    // the first insert wins and both get the same order (the extra Razorpay order is simply
    // never paid and expires on Razorpay's side).
    const ins = await db.query(
      `INSERT INTO payments (booking_id, razorpay_order_id, amount_paise, status)
       VALUES ($1, $2, $3, 'CREATED')
       ON CONFLICT (booking_id) DO NOTHING
       RETURNING razorpay_order_id`,
      [bookingId, order.id, b.amount_paise]
    );
    orderId =
      ins.rows[0]?.razorpay_order_id ??
      (await db.query("SELECT razorpay_order_id FROM payments WHERE booking_id = $1", [bookingId])).rows[0]
        .razorpay_order_id;
  }

  return {
    bookingId,
    orderId,
    amountPaise: b.amount_paise,
    currency: config.currency,
    keyId: config.razorpay.keyId, // public, needed by the checkout popup
    expiresAt: b.expires_at,
  };
}

// ---------------------------------------------------------------------------------------
// 2. confirmBooking — the ONE place a booking becomes CONFIRMED (or gets refunded)
// ---------------------------------------------------------------------------------------
// `payment` is a Razorpay payment entity: { id, order_id, amount, currency, status }.
// Callers must have established it's genuine (browser path: signature + fetched from
// Razorpay; webhook path: webhook signature over the whole payload).
//
// Outcomes:
//   CONFIRMED              seats secured, booking CONFIRMED
//   REFUND_SEATS_LOST      hold expired and someone else took a seat → refund
//   REFUND_SHOW_STARTED    paid after the show began → refund
//   REFUND_BOOKING_CLOSED  booking was released/cancelled before the money arrived → refund
//   ALREADY_PROCESSED      this payment was handled before (second path, duplicate webhook)
//   NOT_CAPTURED / UNKNOWN_ORDER / AMOUNT_MISMATCH   nothing changed
const PAYABLE = ["PAYMENT_PENDING", "EXPIRED"];

async function confirmBooking(payment, { source }) {
  const log = logger.child({ source, orderId: payment.order_id, paymentId: payment.id });

  const known = await db.query("SELECT id, booking_id, amount_paise FROM payments WHERE razorpay_order_id = $1", [
    payment.order_id,
  ]);
  const row = known.rows[0];
  if (!row) {
    log.warn("Payment for an order we don't know");
    return { outcome: "UNKNOWN_ORDER" };
  }
  if (payment.amount !== row.amount_paise || payment.currency !== config.currency) {
    log.error({ expected: row.amount_paise, got: payment.amount }, "Payment amount/currency mismatch");
    return { outcome: "AMOUNT_MISMATCH", bookingId: row.booking_id };
  }
  if (payment.status === "authorized") {
    // Account set to manual capture: take the money now (network call, outside any transaction).
    payment = await gateway.capturePayment(payment.id, payment.amount);
  }
  if (payment.status !== "captured") return { outcome: "NOT_CAPTURED", bookingId: row.booking_id };

  const result = await withTransaction(async (c) => {
    // Lock order everywhere: booking row → payment row → seats in ascending id (D-034).
    const { rows: bRows } = await c.query(
      `SELECT b.id, b.user_id, b.status, sh.starts_at <= NOW() AS show_started
       FROM bookings b JOIN shows sh ON sh.id = b.show_id
       WHERE b.id = $1 FOR UPDATE OF b`,
      [row.booking_id]
    );
    const booking = bRows[0];
    const { rows: pRows } = await c.query(
      "SELECT razorpay_payment_id, status FROM payments WHERE id = $1 FOR UPDATE",
      [row.id]
    );
    const pay = pRows[0];

    // Idempotency: this exact payment was already processed (by the other path, or a
    // duplicate webhook). Nothing to do.
    if (pay.razorpay_payment_id === payment.id) {
      return { outcome: "ALREADY_PROCESSED", bookingStatus: booking.status };
    }
    if (pay.razorpay_payment_id) {
      // A DIFFERENT successful payment for the same order. Razorpay marks an order paid after
      // one success, so this should not happen; flag it loudly rather than guess.
      log.error({ recorded: pay.razorpay_payment_id }, "Second successful payment for one order");
      return { outcome: "DUPLICATE_PAYMENT_FLAGGED", bookingStatus: booking.status };
    }

    let outcome;
    if (PAYABLE.includes(booking.status) && !booking.show_started) {
      // Lock this booking's seats in ascending id order and see if we can still have them:
      // still held by this booking (even if the hold expired, nobody took it), or available
      // under the lazy-expiry rule. Anything else = someone else has it now.
      const { rows: seats } = await c.query(
        `SELECT ss.id, (ss.booking_id = $1 AND ss.status = 'HELD') AS ours, ${seatIsAvailable("ss")} AS available
         FROM booking_seats bs JOIN show_seats ss ON ss.id = bs.show_seat_id
         WHERE bs.booking_id = $1
         ORDER BY ss.id
         FOR UPDATE OF ss`,
        [booking.id]
      );
      if (seats.every((s) => s.ours || s.available)) {
        await c.query(
          `UPDATE show_seats
           SET status = 'BOOKED', booking_id = $1, held_by_user_id = $2, hold_expires_at = NULL
           WHERE id = ANY($3::bigint[])`,
          [booking.id, booking.user_id, seats.map((s) => s.id)]
        );
        assertBookingTransition(booking.status, "CONFIRMED");
        await c.query("UPDATE bookings SET status = 'CONFIRMED' WHERE id = $1", [booking.id]);
        outcome = "CONFIRMED";
      } else {
        await freeSeatsOfBooking(c, booking.id, "HELD"); // release whatever we still held
        assertBookingTransition(booking.status, "REFUNDED");
        await c.query("UPDATE bookings SET status = 'REFUNDED' WHERE id = $1", [booking.id]);
        outcome = "REFUND_SEATS_LOST";
      }
    } else if (PAYABLE.includes(booking.status)) {
      await freeSeatsOfBooking(c, booking.id, "HELD");
      assertBookingTransition(booking.status, "REFUNDED");
      await c.query("UPDATE bookings SET status = 'REFUNDED' WHERE id = $1", [booking.id]);
      outcome = "REFUND_SHOW_STARTED";
    } else {
      // CANCELLED (released before paying), FAILED, REFUNDED...: keep the booking as it is,
      // but the money must go back.
      outcome = "REFUND_BOOKING_CLOSED";
    }

    // Record the payment. UNIQUE(razorpay_payment_id) guarantees one payment can never
    // confirm two bookings. If a refund is owed, write REFUND_PENDING now — in the same
    // transaction as the decision — so it can't be forgotten (D-042).
    await c.query("UPDATE payments SET razorpay_payment_id = $2, status = $3 WHERE id = $1", [
      row.id,
      payment.id,
      outcome === "CONFIRMED" ? "CAPTURED" : "REFUND_PENDING",
    ]);
    return { outcome };
  });

  log.info({ outcome: result.outcome }, "confirmBooking");
  if (result.outcome.startsWith("REFUND_")) {
    await processRefund(row.id); // after COMMIT; on failure the reconciliation job retries
  }
  return { ...result, bookingId: row.booking_id };
}

// ---------------------------------------------------------------------------------------
// 3. Browser path: verify the checkout signature, then confirm
// ---------------------------------------------------------------------------------------
async function verifyBrowserPayment(userId, { orderId, paymentId, signature }) {
  // Proves Razorpay produced this (order, payment) pair. Without the key secret, a user
  // can't fake "payment succeeded" by calling this endpoint themselves.
  if (!verifyPaymentSignature({ orderId, paymentId, signature }, config.razorpay.keySecret)) {
    throw badRequest("INVALID_SIGNATURE", "Payment signature is invalid");
  }
  // Ownership: the order must belong to one of THIS user's bookings (404 otherwise, D-009).
  const own = await db.query(
    `SELECT b.id FROM payments p JOIN bookings b ON b.id = p.booking_id
     WHERE p.razorpay_order_id = $1 AND b.user_id = $2`,
    [orderId, userId]
  );
  if (!own.rows[0]) throw notFound("Booking not found");

  // The signature proves the pairing, not the amount or status → ask Razorpay for the
  // payment itself (server → Razorpay, with our key).
  const payment = await gateway.fetchPayment(paymentId);
  if (payment.order_id !== orderId) throw badRequest("INVALID_PAYMENT", "Payment does not belong to this order");

  const result = await confirmBooking(payment, { source: "browser" });
  return { outcome: result.outcome, booking: await getBookingForUser(userId, own.rows[0].id) };
}

module.exports = { createPaymentOrder, confirmBooking, verifyBrowserPayment };
