// Webhook routes. Mounted in app.js BEFORE express.json() and the per-IP rate limiter:
//  - express.raw keeps the body as the exact bytes Razorpay signed. If express.json parsed
//    it first and we re-serialised it, spacing/key order could change and the signature
//    would never match.
//  - Razorpay sends from a few IPs; a per-IP limit must not drop payment events.
// No JWT here: the caller is Razorpay, authenticated by the signature instead.
const express = require("express");
const { Router } = require("express");
const { handleRazorpayWebhook } = require("../services/webhookService");

const router = Router();
router.post("/razorpay", express.raw({ type: "*/*", limit: "1mb" }), async (req, res) => {
  const result = await handleRazorpayWebhook({
    rawBody: req.body,
    signature: req.get("x-razorpay-signature"),
    eventIdHeader: req.get("x-razorpay-event-id"),
  });
  res.json(result);
});

module.exports = router;
