// THE lazy-expiry rule, written ONCE and reused by every query (D-007).
//
// A seat row may still say HELD after its hold ran out (the cleanup job hasn't run yet).
// Correctness never waits for the cleanup job: every query treats
//   HELD AND hold_expires_at < NOW()   as   AVAILABLE.
//
// These return SQL fragments for a given table alias. The alias always comes from our own
// code (a constant), never from user input, so building SQL text here is safe.

/** WHERE-condition: "this seat can be held right now". */
const seatIsAvailable = (alias = "show_seats") =>
  `(${alias}.status = 'AVAILABLE' OR (${alias}.status = 'HELD' AND ${alias}.hold_expires_at < NOW()))`;

/** SELECT-expression: the status users should see (expired holds shown as AVAILABLE). */
const effectiveSeatStatus = (alias = "show_seats") =>
  `(CASE WHEN ${alias}.status = 'HELD' AND ${alias}.hold_expires_at < NOW()
         THEN 'AVAILABLE' ELSE ${alias}.status END)`;

/**
 * The SAME rule in JavaScript, for seat maps served from the Redis cache (D-060).
 * A cached map can't notice a hold expiring (lazy expiry writes nothing), so we keep each
 * seat's deadline in the cache and apply the rule when serving: correct at the exact second.
 * Uses this server's clock instead of the database's; a few ms of skew only matters for a seat
 * expiring right now, and the hold request (SQL rule) stays the final authority.
 */
function effectiveStatusAt(status, holdExpiresAt, now = Date.now()) {
  if (status === "HELD" && holdExpiresAt && new Date(holdExpiresAt).getTime() < now) return "AVAILABLE";
  return status;
}

module.exports = { seatIsAvailable, effectiveSeatStatus, effectiveStatusAt };
