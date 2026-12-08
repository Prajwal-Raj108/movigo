const paymentService = require("../services/paymentService");

// POST /api/bookings/:id/payment-order
async function createOrder(req, res) {
  res.status(201).json({ order: await paymentService.createPaymentOrder(req.user.id, req.valid.params.id) });
}

// POST /api/payments/verify  (browser path)
async function verify(req, res) {
  const b = req.valid.body;
  const result = await paymentService.verifyBrowserPayment(req.user.id, {
    orderId: b.razorpay_order_id,
    paymentId: b.razorpay_payment_id,
    signature: b.razorpay_signature,
  });
  res.json(result);
}

module.exports = { createOrder, verify };
