// Allowed state transitions, written down once (docs/state-machines.md).
// The table states the RULES; the conditional UPDATEs (WHERE status = ...) and row locks
// ENFORCE them under concurrency. Services call assertTransition() after reading the
// current status under a row lock (SELECT ... FOR UPDATE), so the status can't change
// between the check and the update.
const { conflict } = require("./errors");

const seatTransitions = {
  AVAILABLE: ["HELD"],
  HELD: ["BOOKED", "AVAILABLE"], // paid · released / expired
  BOOKED: ["AVAILABLE"], // booking cancelled
};

const bookingTransitions = {
  PAYMENT_PENDING: ["CONFIRMED", "EXPIRED", "FAILED", "REFUNDED", "CANCELLED"],
  CONFIRMED: ["CANCELLED"],
  // A payment can arrive after the hold expired (D-039): seats still free → CONFIRMED,
  // otherwise refund → REFUNDED. Only confirmBooking() (a verified payment) does this.
  EXPIRED: ["CONFIRMED", "REFUNDED"],
  FAILED: [],
  REFUNDED: [],
  CANCELLED: [],
};

function canTransition(table, from, to) {
  return (table[from] || []).includes(to);
}

function assertBookingTransition(from, to) {
  if (!canTransition(bookingTransitions, from, to)) {
    throw conflict("INVALID_STATE", `Booking is ${from}; it cannot become ${to}`, { from, to });
  }
}

module.exports = { seatTransitions, bookingTransitions, canTransition, assertBookingTransition };
