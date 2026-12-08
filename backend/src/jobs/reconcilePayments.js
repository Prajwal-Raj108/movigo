// Reconciliation job (every 2 min): the safety net for payments.
//
// Webhooks can be delayed (live mode: sometimes minutes) or, rarely, lost; the browser path
// is lost when the tab closes. So we periodically ASK Razorpay (polling, as a backup):
//   1. Orders still CREATED for 2+ minutes: did a payment actually succeed? → confirmBooking()
//   2. Refunds still REFUND_PENDING: retry them (the API call failed earlier).
// Both steps are idempotent; running twice or on several servers is harmless.
const cron = require("node-cron");
const db = require("../db/pool");
const gateway = require("../services/razorpayGateway");
const { confirmBooking } = require("../services/paymentService");
const { processRefund } = require("../services/refundService");
const logger = require("../utils/logger");

async function reconcilePayments({ olderThanSeconds = 120 } = {}) {
  const summary = { checked: 0, confirmed: 0, refundsRetried: 0, errors: 0 };

  // 1. Possibly-paid orders we never heard about. Only the last 24 h (older ones won't be paid).
  const { rows: stuck } = await db.query(
    `SELECT razorpay_order_id FROM payments
     WHERE status = 'CREATED'
       AND created_at < NOW() - make_interval(secs => $1)
       AND created_at > NOW() - interval '24 hours'
     ORDER BY created_at LIMIT 50`,
    [olderThanSeconds]
  );
  for (const { razorpay_order_id: orderId } of stuck) {
    summary.checked++;
    try {
      const attempts = await gateway.fetchOrderPayments(orderId);
      const paid = attempts.find((p) => p.status === "captured" || p.status === "authorized");
      if (paid) {
        const r = await confirmBooking(paid, { source: "reconcile" });
        if (r.outcome !== "ALREADY_PROCESSED") summary.confirmed++;
      }
    } catch (err) {
      summary.errors++;
      logger.error({ err, orderId }, "reconcile: order check failed");
    }
  }

  // 2. Refunds we decided on but couldn't complete yet.
  const { rows: owed } = await db.query(
    `SELECT id FROM payments
     WHERE status = 'REFUND_PENDING' AND updated_at < NOW() - make_interval(secs => $1)
     ORDER BY updated_at LIMIT 50`,
    [Math.min(olderThanSeconds, 60)]
  );
  for (const { id } of owed) {
    const r = await processRefund(id);
    if (r.refunded) summary.refundsRetried++;
    else summary.errors++;
  }
  return summary;
}

function startReconcilePaymentsJob() {
  let running = false;
  return cron.schedule("0 */2 * * * *", async () => {
    if (running) return;
    running = true;
    try {
      const s = await reconcilePayments();
      if (s.checked || s.refundsRetried || s.errors) logger.info(s, "reconcilePayments job");
    } catch (err) {
      logger.error({ err }, "reconcilePayments job failed");
    } finally {
      running = false;
    }
  });
}

module.exports = { reconcilePayments, startReconcilePaymentsJob };
