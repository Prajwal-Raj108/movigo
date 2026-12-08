// Cleanup job (every 30 s): tidies data whose deadline has passed.
//
// It is NOT needed for correctness — every query already treats expired holds as available
// (lazy expiry, D-007). If this job is late, crashes, or runs on several servers at once,
// nothing breaks: each statement is idempotent (running it twice = running it once).
//
// Locking: rows are picked with `ORDER BY id FOR UPDATE SKIP LOCKED`.
//   - ORDER BY id   → locks in ascending order, like every other writer (no deadlocks)
//   - SKIP LOCKED   → a row currently locked by a user's request (e.g. someone is re-holding
//                     that expired seat right now) is skipped instead of waited on.
//                     The job never blocks users; it gets the row next round if still needed.
const cron = require("node-cron");
const db = require("../db/pool");
const logger = require("../utils/logger");

async function expireHolds() {
  // 1. Pending bookings whose hold ran out → EXPIRED.
  const bookings = await db.query(
    `UPDATE bookings SET status = 'EXPIRED'
     WHERE status = 'PAYMENT_PENDING' AND expires_at < NOW()
       AND id IN (SELECT id FROM bookings
                  WHERE status = 'PAYMENT_PENDING' AND expires_at < NOW()
                  ORDER BY id FOR UPDATE SKIP LOCKED)`
  );

  // 2. Expired seat holds → AVAILABLE (clearing holder/booking/expiry together, as the
  //    status-consistency CHECK constraint requires).
  const seats = await db.query(
    `UPDATE show_seats
     SET status = 'AVAILABLE', held_by_user_id = NULL, booking_id = NULL, hold_expires_at = NULL
     WHERE status = 'HELD' AND hold_expires_at < NOW()
       AND id IN (SELECT id FROM show_seats
                  WHERE status = 'HELD' AND hold_expires_at < NOW()
                  ORDER BY id FOR UPDATE SKIP LOCKED)`
  );

  // 3. Idempotency keys: IN_PROGRESS for > 5 min means the server died mid-request
  //    (its transaction rolled back) → forget it so the client can retry.
  //    Completed keys are kept 24 h — retries happen within seconds or minutes.
  const keys = await db.query(
    `DELETE FROM idempotency_keys
     WHERE (status = 'IN_PROGRESS' AND created_at < NOW() - interval '5 minutes')
        OR created_at < NOW() - interval '24 hours'`
  );

  return { bookingsExpired: bookings.rowCount, seatsFreed: seats.rowCount, keysDeleted: keys.rowCount };
}

function startExpireHoldsJob() {
  let running = false; // don't start a new run while the previous one is still going
  return cron.schedule("*/30 * * * * *", async () => {
    if (running) return;
    running = true;
    try {
      const result = await expireHolds();
      if (result.bookingsExpired || result.seatsFreed || result.keysDeleted) {
        logger.info(result, "expireHolds job");
      }
    } catch (err) {
      logger.error({ err }, "expireHolds job failed");
    } finally {
      running = false;
    }
  });
}

module.exports = { expireHolds, startExpireHoldsJob };
