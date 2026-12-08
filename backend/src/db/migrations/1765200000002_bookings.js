// Migration 2: bookings and per-show seat status — the tables where concurrency matters.

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE bookings (
      id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),   -- UUID: not guessable (D-009)
      user_id      uuid NOT NULL REFERENCES users (id),
      show_id      integer NOT NULL REFERENCES shows (id),
      status       text NOT NULL CHECK (status IN
                     ('PAYMENT_PENDING', 'CONFIRMED', 'EXPIRED', 'FAILED', 'REFUNDED', 'CANCELLED')),
      amount_paise integer NOT NULL CHECK (amount_paise >= 0),   -- money as integer paise (D-011)
      expires_at   timestamptz NOT NULL,                         -- hold deadline
      created_at   timestamptz NOT NULL DEFAULT NOW(),
      updated_at   timestamptz NOT NULL DEFAULT NOW()
    );
    CREATE INDEX bookings_user_idx ON bookings (user_id, created_at DESC);   -- "my bookings"
    CREATE INDEX bookings_status_expires_idx ON bookings (status, expires_at); -- cleanup job
    -- Partial UNIQUE index: at most ONE pending hold per user per show (anti-hoarding).
    -- Only rows with status PAYMENT_PENDING are in this index, so finished bookings don't count.
    CREATE UNIQUE INDEX bookings_one_pending_per_user_show
      ON bookings (user_id, show_id) WHERE status = 'PAYMENT_PENDING';
    CREATE TRIGGER bookings_updated_at BEFORE UPDATE ON bookings
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();

    -- Status of each seat for each show. Holds are atomic conditional UPDATEs on this table.
    CREATE TABLE show_seats (
      id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      show_id         integer NOT NULL REFERENCES shows (id),
      seat_id         integer NOT NULL REFERENCES seats (id),
      status          text NOT NULL DEFAULT 'AVAILABLE' CHECK (status IN ('AVAILABLE', 'HELD', 'BOOKED')),
      price_paise     integer NOT NULL CHECK (price_paise > 0),
      held_by_user_id uuid REFERENCES users (id),
      booking_id      uuid REFERENCES bookings (id),   -- the ONE booking holding/owning this seat
      hold_expires_at timestamptz,
      updated_at      timestamptz NOT NULL DEFAULT NOW(),
      UNIQUE (show_id, seat_id),
      -- The columns must agree with the status. The database refuses inconsistent rows
      -- even if application code has a bug.
      CONSTRAINT show_seats_status_consistent CHECK (
        (status = 'AVAILABLE' AND held_by_user_id IS NULL AND booking_id IS NULL AND hold_expires_at IS NULL)
        OR (status = 'HELD' AND held_by_user_id IS NOT NULL AND booking_id IS NOT NULL AND hold_expires_at IS NOT NULL)
        OR (status = 'BOOKED' AND booking_id IS NOT NULL AND hold_expires_at IS NULL)
      )
    );
    CREATE INDEX show_seats_show_status_idx ON show_seats (show_id, status);
    CREATE INDEX show_seats_booking_idx ON show_seats (booking_id) WHERE booking_id IS NOT NULL;
    CREATE INDEX show_seats_held_expiry_idx ON show_seats (hold_expires_at) WHERE status = 'HELD';
    CREATE TRIGGER show_seats_updated_at BEFORE UPDATE ON show_seats
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();

    -- Which seats a booking contained, with the price at booking time (history; prices may change).
    CREATE TABLE booking_seats (
      booking_id   uuid NOT NULL REFERENCES bookings (id),
      show_seat_id bigint NOT NULL REFERENCES show_seats (id),
      price_paise  integer NOT NULL CHECK (price_paise > 0),
      PRIMARY KEY (booking_id, show_seat_id)
    );
  `);
};

exports.down = (pgm) => {
  pgm.sql(`DROP TABLE booking_seats, show_seats, bookings;`);
};
