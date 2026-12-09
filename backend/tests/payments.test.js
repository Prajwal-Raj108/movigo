// Payments end to end (with a fake Razorpay): order → browser verify / webhook → confirm,
// plus every edge case from docs/payments.md.
jest.mock("../src/services/razorpayGateway", () => require("./fakeGateway"));

const crypto = require("crypto");
const fake = require("./fakeGateway");
const config = require("../src/config");
const { hmacHex } = require("../src/utils/signatures");
const { expireHolds } = require("../src/jobs/expireHolds");
const { reconcilePayments } = require("../src/jobs/reconcilePayments");
const { startServer, resetDb, seedShow, createUser, hold, pool } = require("./helpers");

let server, api;
beforeAll(async () => ({ server, api } = await startServer()));
afterAll(async () => {
  server.close();
  await pool.end();
});
beforeEach(async () => {
  await resetDb();
  fake.__reset();
});

const as = (u) => ({ Authorization: `Bearer ${u.token}` });

// A user holds 2 seats and creates the payment order.
async function heldAndOrdered({ seats = 2, startsInMinutes } = {}) {
  const show = await seedShow({ startsInMinutes });
  const user = await createUser("payer");
  const booking = (await hold(api, user, show.showId, show.seatIds.slice(0, seats))).body.booking;
  const res = await api
    .post(`/api/bookings/${booking.id}/payment-order`)
    .set(as(user))
    .set("Idempotency-Key", crypto.randomUUID());
  return { show, user, booking, order: res.body.order, res };
}

// What Razorpay's checkout hands the browser after a successful payment.
const checkoutResponse = (orderId, paymentId) => ({
  razorpay_order_id: orderId,
  razorpay_payment_id: paymentId,
  razorpay_signature: hmacHex(`${orderId}|${paymentId}`, config.razorpay.keySecret),
});

// What Razorpay's servers send to our webhook URL.
function webhook(event, payment, eventId = `evt_${crypto.randomUUID()}`, secret = config.razorpay.webhookSecret) {
  const body = JSON.stringify({ event, payload: { payment: { entity: payment } } });
  return api
    .post("/api/webhooks/razorpay")
    .set("Content-Type", "application/json")
    .set("X-Razorpay-Signature", hmacHex(body, secret))
    .set("X-Razorpay-Event-Id", eventId)
    .send(body);
}

const bookingStatus = async (id) => (await pool.query("SELECT status FROM bookings WHERE id = $1", [id])).rows[0].status;
const paymentRow = async (bookingId) =>
  (await pool.query("SELECT * FROM payments WHERE booking_id = $1", [bookingId])).rows[0];
const seatStatuses = async (ids) =>
  (await pool.query("SELECT status FROM show_seats WHERE id = ANY($1) ORDER BY id", [ids])).rows.map((r) => r.status);

describe("payment order", () => {
  test("amount comes from the server; order saved before paying; repeat reuses it", async () => {
    const { user, booking, order, res } = await heldAndOrdered();
    expect(res.status).toBe(201);
    expect(order).toMatchObject({ amountPaise: 40000, currency: "INR", keyId: config.razorpay.keyId });
    expect(await paymentRow(booking.id)).toMatchObject({ razorpay_order_id: order.orderId, status: "CREATED", amount_paise: 40000 });

    const again = await api.post(`/api/bookings/${booking.id}/payment-order`).set(as(user)).set("Idempotency-Key", crypto.randomUUID());
    expect(again.body.order.orderId).toBe(order.orderId);
    expect(fake.__state.orders.size).toBe(1); // only one Razorpay order ever created
  });

  test("not my booking → 404; expired hold → 409; released booking → 409", async () => {
    const { user, booking } = await heldAndOrdered();
    const other = await createUser("other");
    const key = () => crypto.randomUUID();
    expect((await api.post(`/api/bookings/${booking.id}/payment-order`).set(as(other)).set("Idempotency-Key", key())).status).toBe(404);

    const show = await seedShow();
    const b2 = (await hold(api, user, show.showId, [show.seatIds[0]])).body.booking;
    await pool.query("UPDATE bookings SET expires_at = NOW() - interval '1 second' WHERE id = $1", [b2.id]);
    const expired = await api.post(`/api/bookings/${b2.id}/payment-order`).set(as(user)).set("Idempotency-Key", key());
    expect(expired.body.error.code).toBe("HOLD_EXPIRED");

    const b3 = (await hold(api, other, show.showId, [show.seatIds[5]])).body.booking;
    await api.delete(`/api/bookings/${b3.id}/hold`).set(as(other));
    const released = await api.post(`/api/bookings/${b3.id}/payment-order`).set(as(other)).set("Idempotency-Key", key());
    expect(released.body.error.code).toBe("INVALID_STATE");
  });
});

describe("browser path", () => {
  test("forged signature is rejected and nothing changes", async () => {
    const { user, booking, order } = await heldAndOrdered();
    const payment = fake.__pay(order.orderId);
    const res = await api
      .post("/api/payments/verify")
      .set(as(user))
      .send({ ...checkoutResponse(order.orderId, payment.id), razorpay_signature: "f".repeat(64) });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_SIGNATURE");
    expect(await bookingStatus(booking.id)).toBe("PAYMENT_PENDING");
  });

  test("valid payment → CONFIRMED, seats BOOKED; repeating is harmless", async () => {
    const { show, user, booking, order } = await heldAndOrdered();
    const payment = fake.__pay(order.orderId);
    const res = await api.post("/api/payments/verify").set(as(user)).send(checkoutResponse(order.orderId, payment.id));
    expect(res.status).toBe(200);
    expect(res.body.outcome).toBe("CONFIRMED");
    expect(res.body.booking.status).toBe("CONFIRMED");
    expect(await seatStatuses(show.seatIds.slice(0, 2))).toEqual(["BOOKED", "BOOKED"]);
    expect(await paymentRow(booking.id)).toMatchObject({ status: "CAPTURED", razorpay_payment_id: payment.id });

    const again = await api.post("/api/payments/verify").set(as(user)).send(checkoutResponse(order.orderId, payment.id));
    expect(again.body.outcome).toBe("ALREADY_PROCESSED");
    expect(again.body.booking.status).toBe("CONFIRMED");
  });

  test("someone else's (validly signed) payment response → 404", async () => {
    const { order } = await heldAndOrdered();
    const payment = fake.__pay(order.orderId);
    const attacker = await createUser("attacker");
    const res = await api.post("/api/payments/verify").set(as(attacker)).send(checkoutResponse(order.orderId, payment.id));
    expect(res.status).toBe(404);
  });

  test("an authorized (not yet captured) payment is captured, then confirmed", async () => {
    const { user, booking, order } = await heldAndOrdered();
    const payment = fake.__pay(order.orderId, { status: "authorized" });
    const res = await api.post("/api/payments/verify").set(as(user)).send(checkoutResponse(order.orderId, payment.id));
    expect(res.body.outcome).toBe("CONFIRMED");
    expect(fake.__state.payments.get(payment.id).status).toBe("captured");
    expect(await bookingStatus(booking.id)).toBe("CONFIRMED");
  });

  test("payment amount different from our record → not confirmed", async () => {
    const { user, booking, order } = await heldAndOrdered();
    const payment = fake.__pay(order.orderId, { amount: 100 }); // ₹1 instead of ₹400
    const res = await api.post("/api/payments/verify").set(as(user)).send(checkoutResponse(order.orderId, payment.id));
    expect(res.body.outcome).toBe("AMOUNT_MISMATCH");
    expect(await bookingStatus(booking.id)).toBe("PAYMENT_PENDING");
  });
});

describe("webhook path", () => {
  test("forged signature → 400; genuine event → CONFIRMED; redelivery → duplicate", async () => {
    const { booking, order } = await heldAndOrdered();
    const payment = fake.__pay(order.orderId);

    const forged = await webhook("payment.captured", payment, "evt_x", "wrong-secret");
    expect(forged.status).toBe(400);
    expect(await bookingStatus(booking.id)).toBe("PAYMENT_PENDING");

    const first = await webhook("payment.captured", payment, "evt_1");
    expect(first.body).toMatchObject({ status: "processed", outcome: "CONFIRMED" });
    const again = await webhook("payment.captured", payment, "evt_1");
    expect(again.body.status).toBe("duplicate");
    expect(await bookingStatus(booking.id)).toBe("CONFIRMED");
  });

  test("payment.failed keeps the hold (user may retry on the same order)", async () => {
    const { booking, order } = await heldAndOrdered();
    const failed = fake.__pay(order.orderId, { status: "failed" });
    const res = await webhook("payment.failed", failed);
    expect(res.body.outcome).toBe("PAYMENT_FAILED_NOTED");
    expect(await bookingStatus(booking.id)).toBe("PAYMENT_PENDING");
  });

  test("browser path and two webhooks arrive at the same moment → confirmed exactly once", async () => {
    const { user, booking, order } = await heldAndOrdered();
    const payment = fake.__pay(order.orderId);
    const results = await Promise.all([
      api.post("/api/payments/verify").set(as(user)).send(checkoutResponse(order.orderId, payment.id)),
      webhook("payment.captured", payment),
      webhook("order.paid", payment),
    ]);
    results.forEach((r) => expect(r.status).toBe(200));
    const outcomes = [results[0].body.outcome, results[1].body.outcome, results[2].body.outcome].sort();
    expect(outcomes).toEqual(["ALREADY_PROCESSED", "ALREADY_PROCESSED", "CONFIRMED"]);
    expect(await bookingStatus(booking.id)).toBe("CONFIRMED");
    expect(fake.__state.refunds).toHaveLength(0);
  });
});

describe("late and unusual payments", () => {
  test("paid after the hold expired, seats still free → seats given anyway (EXPIRED → CONFIRMED)", async () => {
    const { show, booking, order } = await heldAndOrdered();
    await pool.query("UPDATE show_seats SET hold_expires_at = NOW() - interval '1 s' WHERE booking_id = $1", [booking.id]);
    await pool.query("UPDATE bookings SET expires_at = NOW() - interval '1 s' WHERE id = $1", [booking.id]);
    await expireHolds(); // cleanup ran: booking EXPIRED, seats AVAILABLE
    expect(await bookingStatus(booking.id)).toBe("EXPIRED");

    const res = await webhook("payment.captured", fake.__pay(order.orderId));
    expect(res.body.outcome).toBe("CONFIRMED");
    expect(await seatStatuses(show.seatIds.slice(0, 2))).toEqual(["BOOKED", "BOOKED"]);
  });

  test("paid after the hold expired and someone took a seat → automatic refund", async () => {
    const { show, booking, order } = await heldAndOrdered();
    await pool.query("UPDATE show_seats SET hold_expires_at = NOW() - interval '1 s' WHERE booking_id = $1", [booking.id]);
    await pool.query("UPDATE bookings SET expires_at = NOW() - interval '1 s' WHERE id = $1", [booking.id]);
    const thief = await createUser("fast");
    expect((await hold(api, thief, show.showId, [show.seatIds[1]])).status).toBe(201);

    const payment = fake.__pay(order.orderId);
    const res = await webhook("payment.captured", payment);
    expect(res.body.outcome).toBe("REFUND_SEATS_LOST");
    expect(await bookingStatus(booking.id)).toBe("REFUNDED");
    expect(fake.__state.refunds).toEqual([expect.objectContaining({ payment_id: payment.id, amount: 40000 })]);
    expect((await paymentRow(booking.id)).status).toBe("REFUNDED");
    // the other user's hold is untouched; our other seat was released
    expect(await seatStatuses(show.seatIds.slice(0, 2))).toEqual(["AVAILABLE", "HELD"]);
  });

  test("paid after the user released the hold → refund, booking stays CANCELLED", async () => {
    const { user, booking, order } = await heldAndOrdered();
    await api.delete(`/api/bookings/${booking.id}/hold`).set(as(user));
    const res = await webhook("payment.captured", fake.__pay(order.orderId));
    expect(res.body.outcome).toBe("REFUND_BOOKING_CLOSED");
    expect(await bookingStatus(booking.id)).toBe("CANCELLED");
    expect(fake.__state.refunds).toHaveLength(1);
  });

  test("paid after the show started → refund", async () => {
    const { booking, order } = await heldAndOrdered({ startsInMinutes: 120 });
    await pool.query("UPDATE shows SET starts_at = NOW() - interval '1 minute'");
    const res = await webhook("payment.captured", fake.__pay(order.orderId));
    expect(res.body.outcome).toBe("REFUND_SHOW_STARTED");
    expect(await bookingStatus(booking.id)).toBe("REFUNDED");
  });
});

describe("refunds and reconciliation", () => {
  test("cancelling a confirmed booking refunds the payment in full", async () => {
    const { show, user, booking, order } = await heldAndOrdered();
    const payment = fake.__pay(order.orderId);
    await webhook("payment.captured", payment);

    const res = await api.post(`/api/bookings/${booking.id}/cancel`).set(as(user));
    expect(res.body.booking.status).toBe("CANCELLED");
    expect(await paymentRow(booking.id)).toMatchObject({ status: "REFUNDED" });
    // The booking the UI reads shows the refund state too.
    const mine = await api.get(`/api/bookings/${booking.id}`).set(as(user));
    expect(mine.body.booking.paymentStatus).toBe("REFUNDED");
    expect(fake.__state.refunds).toEqual([expect.objectContaining({ payment_id: payment.id, amount: 40000 })]);
    expect(await seatStatuses(show.seatIds.slice(0, 2))).toEqual(["AVAILABLE", "AVAILABLE"]);
  });

  test("refund API down → stays REFUND_PENDING → reconciliation retries → refunded exactly once", async () => {
    const { user, booking, order } = await heldAndOrdered();
    await webhook("payment.captured", fake.__pay(order.orderId));

    fake.__state.failRefunds = 1; // next refund call fails
    await api.post(`/api/bookings/${booking.id}/cancel`).set(as(user));
    expect((await paymentRow(booking.id)).status).toBe("REFUND_PENDING");
    expect(fake.__state.refunds).toHaveLength(0);

    const summary = await reconcilePayments({ olderThanSeconds: 0 });
    expect(summary.refundsRetried).toBe(1);
    expect((await paymentRow(booking.id)).status).toBe("REFUNDED");
    await reconcilePayments({ olderThanSeconds: 0 }); // running again does nothing
    expect(fake.__state.refunds).toHaveLength(1);
  });

  test("paid but no webhook and tab closed → reconciliation finds it and confirms", async () => {
    const { booking, order } = await heldAndOrdered();
    fake.__pay(order.orderId); // customer paid; we heard nothing
    const summary = await reconcilePayments({ olderThanSeconds: 0 });
    expect(summary).toMatchObject({ checked: 1, confirmed: 1 });
    expect(await bookingStatus(booking.id)).toBe("CONFIRMED");
  });
});
