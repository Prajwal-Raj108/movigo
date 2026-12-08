// Razorpay → our server. One URL for the whole app; Razorpay POSTs an event whenever
// something happens (payment captured, failed, order paid...).
//
// Rules for receiving webhooks safely:
//   1. Verify the signature over the RAW body (the exact bytes Razorpay signed).
//   2. Deliveries are "at least once": the same event can arrive twice → record each event
//      id in webhook_events and skip ones already processed.
//   3. Answer 2xx quickly. An error / timeout makes Razorpay retry later (that's good:
//      a failed processing attempt gets another chance).
const crypto = require("crypto");
const config = require("../config");
const db = require("../db/pool");
const { confirmBooking } = require("./paymentService");
const { verifyWebhookSignature } = require("../utils/signatures");
const { AppError, badRequest } = require("../utils/errors");
const logger = require("../utils/logger");

async function handleRazorpayWebhook({ rawBody, signature, eventIdHeader }) {
  if (!config.razorpay.webhookSecret) {
    throw new AppError(503, "WEBHOOKS_NOT_CONFIGURED", "Webhook secret is not configured");
  }
  if (!Buffer.isBuffer(rawBody) || !verifyWebhookSignature(rawBody, signature, config.razorpay.webhookSecret)) {
    throw badRequest("INVALID_SIGNATURE", "Webhook signature is invalid");
  }
  const event = JSON.parse(rawBody.toString("utf8"));
  // Razorpay sends a unique id per event in this header. Fallback: hash of the body.
  const eventId = eventIdHeader || crypto.createHash("sha256").update(rawBody).digest("hex");

  // Dedupe: the PRIMARY KEY on event_id decides "first time or seen before".
  const ins = await db.query(
    `INSERT INTO webhook_events (event_id, type, payload) VALUES ($1, $2, $3)
     ON CONFLICT (event_id) DO NOTHING RETURNING event_id`,
    [eventId, event.event, event]
  );
  if (ins.rowCount === 0) {
    const seen = await db.query("SELECT processed_at FROM webhook_events WHERE event_id = $1", [eventId]);
    if (seen.rows[0]?.processed_at) return { status: "duplicate", eventId };
    // Seen but never finished (an earlier attempt crashed): process again —
    // confirmBooking() is idempotent, so this is safe.
  }

  let result = { outcome: "IGNORED" };
  switch (event.event) {
    case "payment.captured":
    case "order.paid":
      result = await confirmBooking(event.payload.payment.entity, { source: "webhook" });
      break;
    case "payment.failed":
      // Keep the hold: the user can retry on the same order until the hold expires (D-019).
      logger.info(
        { orderId: event.payload.payment.entity.order_id, reason: event.payload.payment.entity.error_description },
        "Payment attempt failed"
      );
      result = { outcome: "PAYMENT_FAILED_NOTED" };
      break;
    default:
      break; // events we didn't subscribe to: acknowledge and ignore
  }

  await db.query("UPDATE webhook_events SET processed_at = NOW() WHERE event_id = $1", [eventId]);
  return { status: "processed", eventId, outcome: result.outcome };
}

module.exports = { handleRazorpayWebhook };
