// Migration 4 (stage 2): payment refinements.
//  - ONE Razorpay order per booking (the amount never changes, and Razorpay lets a user
//    retry a failed payment on the same order) → UNIQUE(booking_id). Two tabs asking for an
//    order at once can't create two payable orders for one booking.
//  - REFUND_PENDING: "we owe this money back" is written in the DB BEFORE calling the
//    refund API. If that call fails (network, crash), the reconciliation job finds the row
//    and retries — a refund can't be forgotten.
//  - refunded_at for history.

exports.up = (pgm) => {
  pgm.sql(`
    DROP INDEX payments_booking_idx;
    ALTER TABLE payments ADD CONSTRAINT payments_booking_unique UNIQUE (booking_id);

    ALTER TABLE payments DROP CONSTRAINT payments_status_check;
    ALTER TABLE payments ADD CONSTRAINT payments_status_check
      CHECK (status IN ('CREATED', 'CAPTURED', 'FAILED', 'REFUND_PENDING', 'REFUNDED'));

    ALTER TABLE payments ADD COLUMN refunded_at timestamptz;

    -- Reconciliation job: "orders still CREATED" and "refunds still pending".
    CREATE INDEX payments_status_updated_idx ON payments (status, updated_at);
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP INDEX payments_status_updated_idx;
    ALTER TABLE payments DROP COLUMN refunded_at;
    ALTER TABLE payments DROP CONSTRAINT payments_status_check;
    ALTER TABLE payments ADD CONSTRAINT payments_status_check
      CHECK (status IN ('CREATED', 'CAPTURED', 'FAILED', 'REFUNDED'));
    ALTER TABLE payments DROP CONSTRAINT payments_booking_unique;
    CREATE INDEX payments_booking_idx ON payments (booking_id);
  `);
};
