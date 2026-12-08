// In-memory stand-in for razorpayGateway.js (same functions, same shapes as Razorpay's API).
// Tests use jest.mock to swap it in: no network, no real keys, and we can simulate
// "the customer paid", "refund API is down", etc.
const crypto = require("crypto");

const rand = () => crypto.randomBytes(7).toString("hex");
const state = { orders: new Map(), payments: new Map(), refunds: [], failRefunds: 0 };

function __reset() {
  state.orders.clear();
  state.payments.clear();
  state.refunds.length = 0;
  state.failRefunds = 0;
}

/** Test helper: the customer pays an order in the checkout popup. */
function __pay(orderId, { status = "captured", amount } = {}) {
  const order = state.orders.get(orderId);
  const p = { id: `pay_${rand()}`, order_id: orderId, amount: amount ?? order.amount, currency: "INR", status, amount_refunded: 0 };
  state.payments.set(p.id, p);
  return { ...p };
}

async function createOrder({ amountPaise, receipt, notes }) {
  const order = { id: `order_${rand()}`, amount: amountPaise, currency: "INR", receipt, notes, status: "created" };
  state.orders.set(order.id, order);
  return { ...order };
}

async function fetchPayment(paymentId) {
  const p = state.payments.get(paymentId);
  if (!p) throw new Error("Razorpay API error: payment not found");
  return { ...p };
}

async function capturePayment(paymentId) {
  const p = state.payments.get(paymentId);
  p.status = "captured";
  return { ...p };
}

async function fetchOrderPayments(orderId) {
  return [...state.payments.values()].filter((p) => p.order_id === orderId).map((p) => ({ ...p }));
}

async function refundPayment(paymentId, amountPaise) {
  if (state.failRefunds > 0) {
    state.failRefunds--;
    throw new Error("Razorpay API error: simulated network failure");
  }
  const p = state.payments.get(paymentId);
  if (p.amount_refunded + amountPaise > p.amount) throw new Error("Razorpay API error: refund exceeds payment");
  p.amount_refunded += amountPaise;
  const refund = { id: `rfnd_${rand()}`, payment_id: paymentId, amount: amountPaise };
  state.refunds.push(refund);
  return { ...refund };
}

module.exports = {
  createOrder,
  fetchPayment,
  capturePayment,
  fetchOrderPayments,
  refundPayment,
  __state: state,
  __reset,
  __pay,
};
