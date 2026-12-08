// Refunds. The DECISION to refund is always stored first (payments.status = 'REFUND_PENDING',
// in the same transaction as the reason). This function then performs it via Razorpay.
// If the API call fails, the row stays REFUND_PENDING and the reconciliation job retries (D-042).
const db = require("../db/pool");
const gateway = require("./razorpayGateway");
const logger = require("../utils/logger");

async function markRefunded(paymentRowId, refundId) {
  await db.query(
    `UPDATE payments SET status = 'REFUNDED', refund_id = $2, refunded_at = NOW()
     WHERE id = $1 AND status = 'REFUND_PENDING'`,
    [paymentRowId, refundId]
  );
}

/** Performs a pending refund. Safe to call repeatedly: does nothing unless status is REFUND_PENDING. */
async function processRefund(paymentRowId) {
  const { rows } = await db.query("SELECT razorpay_payment_id, amount_paise, status FROM payments WHERE id = $1", [
    paymentRowId,
  ]);
  const p = rows[0];
  if (!p || p.status !== "REFUND_PENDING") return { refunded: false };

  try {
    const refund = await gateway.refundPayment(p.razorpay_payment_id, p.amount_paise, { paymentRowId });
    await markRefunded(paymentRowId, refund.id);
    logger.info({ paymentRowId, refundId: refund.id }, "Refund issued");
    return { refunded: true, refundId: refund.id };
  } catch (err) {
    // Maybe an earlier attempt DID refund but its response was lost. Ask Razorpay before
    // retrying, so we never try to refund twice.
    try {
      const payment = await gateway.fetchPayment(p.razorpay_payment_id);
      if (payment.amount_refunded >= p.amount_paise) {
        await markRefunded(paymentRowId, null);
        return { refunded: true, refundId: null };
      }
    } catch {
      /* fall through: leave REFUND_PENDING for the reconciliation job */
    }
    logger.error({ err, paymentRowId }, "Refund failed; will retry in reconciliation");
    return { refunded: false, error: err.message };
  }
}

module.exports = { processRefund };
