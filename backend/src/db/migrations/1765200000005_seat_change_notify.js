// Migration 5 (stage 4): announce every seat change with Postgres LISTEN/NOTIFY.
//
// Seats change in 6 places (hold, release, cancel, 3× in confirmBooking, expiry job). Instead
// of remembering to "clear the cache + tell the browsers" in each one, ONE trigger on
// show_seats sends a notification on channel 'seat_changes'. Every API server LISTENs, then
// clears the cached seat map and pushes the change to its Socket.IO viewers.
//
// Why this is safe: NOTIFY is transactional. Postgres delivers it only AFTER the transaction
// COMMITs (and never if it rolls back), so "DB first, cache second" is guaranteed, and a
// rolled-back hold (all-or-none) announces nothing.
//
// Fires when the visible state can change: status, or hold_expires_at (an expired hold being
// taken by someone else stays HELD but gets a new deadline).

exports.up = (pgm) => {
  pgm.sql(`
    CREATE FUNCTION notify_seat_change() RETURNS trigger AS $$
    BEGIN
      PERFORM pg_notify('seat_changes', json_build_object(
        'showId', NEW.show_id,
        'seatId', NEW.id,
        'status', NEW.status,
        'holdExpiresAt', NEW.hold_expires_at
      )::text);
      RETURN NULL; -- AFTER trigger: return value is ignored
    END;
    $$ LANGUAGE plpgsql;

    CREATE TRIGGER show_seats_notify_change
      AFTER UPDATE ON show_seats
      FOR EACH ROW
      WHEN (OLD.status IS DISTINCT FROM NEW.status
            OR OLD.hold_expires_at IS DISTINCT FROM NEW.hold_expires_at)
      EXECUTE FUNCTION notify_seat_change();
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP TRIGGER show_seats_notify_change ON show_seats;
    DROP FUNCTION notify_seat_change();
  `);
};
