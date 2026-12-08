// The ONLY file that talks to Razorpay's API. Everything else calls these functions.
//
// Why a wrapper ("gateway") instead of using the razorpay library everywhere?
//   - Tests replace this one module with a fake (no network, no real keys) — jest.mock.
//   - If we switched to another payment provider, only this file would change.
//
// Calls go OUR server → Razorpay (with the key id + key secret). Webhooks are the
// opposite direction and live in webhookService.js.
const Razorpay = require("razorpay");
const config = require("../config");
const { AppError } = require("../utils/errors");

let client;
function getClient() {
  if (!config.razorpay.keyId || !config.razorpay.keySecret) {
    throw new AppError(503, "PAYMENTS_NOT_CONFIGURED", "Payments are not configured on this server");
  }
  client ??= new Razorpay({ key_id: config.razorpay.keyId, key_secret: config.razorpay.keySecret });
  return client;
}

// The razorpay library rejects with { statusCode, error: { description } } — turn that into
// a normal Error so logs show something useful.
async function call(fn) {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof AppError) throw err;
    const e = new Error(`Razorpay API error: ${err?.error?.description || err?.message || "unknown"}`);
    e.razorpay = err;
    throw e;
  }
}

/** Create an order: the amount the customer will pay. receipt = our booking id (≤ 40 chars). */
function createOrder({ amountPaise, receipt, notes }) {
  return call(() =>
    getClient().orders.create({ amount: amountPaise, currency: config.currency, receipt, notes })
  );
}

/** Fetch one payment: { id, order_id, amount, currency, status: created|authorized|captured|refunded|failed, ... } */
function fetchPayment(paymentId) {
  return call(() => getClient().payments.fetch(paymentId));
}

/** Capture an authorized payment (only needed if the account does not auto-capture). */
function capturePayment(paymentId, amountPaise) {
  return call(() => getClient().payments.capture(paymentId, amountPaise, config.currency));
}

/** All payment attempts for an order (used by the reconciliation job). */
async function fetchOrderPayments(orderId) {
  const res = await call(() => getClient().orders.fetchPayments(orderId));
  return res.items || [];
}

/** Full refund of a captured payment. */
function refundPayment(paymentId, amountPaise, notes) {
  return call(() => getClient().payments.refund(paymentId, { amount: amountPaise, notes }));
}

module.exports = { createOrder, fetchPayment, capturePayment, fetchOrderPayments, refundPayment };
