const { Router } = require("express");
const { z } = require("zod");
const { validate } = require("../middleware/validate");
const { requireAuth } = require("../middleware/auth");
const ctrl = require("../controllers/paymentController");

// Field names exactly as Razorpay's checkout success handler gives them to the browser.
const verifyBody = z.object({
  razorpay_order_id: z.string().min(1).max(100),
  razorpay_payment_id: z.string().min(1).max(100),
  razorpay_signature: z.string().min(1).max(200),
});

const router = Router();
// No Idempotency-Key needed here: confirmBooking() is idempotent by state — a repeat sees
// "this payment was already processed" and returns the same booking (D-044).
router.post("/verify", requireAuth, validate({ body: verifyBody }), ctrl.verify);

module.exports = router;
