// HMAC signature checks — how we know a message really came from Razorpay.
//
// HMAC-SHA256(message, secret) produces a code that only someone who knows the secret can
// compute. Razorpay computes it and sends it; we recompute it with OUR copy of the secret
// and compare. Match → genuine and unmodified. Anyone can SEND us "payment succeeded",
// but without the secret they can't produce a matching signature.
const crypto = require("crypto");

const hmacHex = (message, secret) => crypto.createHmac("sha256", secret).update(message).digest("hex");

// Constant-time comparison: a normal === stops at the first different character, so the
// response time would leak how many leading characters were right (a timing attack).
function safeEqual(a, b) {
  const bufA = Buffer.from(String(a ?? ""), "utf8");
  const bufB = Buffer.from(String(b ?? ""), "utf8");
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

/** Browser path: Razorpay signs "<order_id>|<payment_id>" with the KEY SECRET. */
function verifyPaymentSignature({ orderId, paymentId, signature }, keySecret) {
  return safeEqual(hmacHex(`${orderId}|${paymentId}`, keySecret), signature);
}

/** Webhook path: Razorpay signs the RAW request body bytes with the WEBHOOK SECRET. */
function verifyWebhookSignature(rawBody, signature, webhookSecret) {
  return safeEqual(hmacHex(rawBody, webhookSecret), signature);
}

module.exports = { hmacHex, verifyPaymentSignature, verifyWebhookSignature };
