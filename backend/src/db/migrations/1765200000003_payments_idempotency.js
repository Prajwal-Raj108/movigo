// Migration 3: payments (used in stage 2), idempotency keys, webhook events.
// Created now so stage 2 needs no schema change for its core tables.

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE payments (
      id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      booking_id          uuid NOT NULL REFERENCES bookings (id),
      razorpay_order_id   text NOT NULL UNIQUE,   -- saved BEFORE the user pays
      razorpay_payment_id text UNIQUE,            -- one payment can't confirm two bookings
      amount_paise        integer NOT NULL CHECK (amount_paise > 0),
      status              text NOT NULL CHECK (status IN ('CREATED', 'CAPTURED', 'FAILED', 'REFUNDED')),
      refund_id           text,
      created_at          timestamptz NOT NULL DEFAULT NOW(),
      updated_at          timestamptz NOT NULL DEFAULT NOW()
    );
    CREATE INDEX payments_booking_idx ON payments (booking_id);
    CREATE TRIGGER payments_updated_at BEFORE UPDATE ON payments
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();

    -- One row per (user, Idempotency-Key). The UNIQUE constraint is what detects repeats,
    -- including two identical requests arriving at the same instant.
    CREATE TABLE idempotency_keys (
      id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id       uuid NOT NULL REFERENCES users (id),
      key           text NOT NULL,
      endpoint      text NOT NULL,
      request_hash  text NOT NULL,            -- same key + different body = client bug → rejected
      status        text NOT NULL CHECK (status IN ('IN_PROGRESS', 'COMPLETED')),
      response_code integer,
      response_body jsonb,
      created_at    timestamptz NOT NULL DEFAULT NOW(),
      UNIQUE (user_id, key)
    );
    CREATE INDEX idempotency_keys_created_idx ON idempotency_keys (created_at);

    -- Razorpay webhooks are delivered at least once; the PK on event_id makes repeats detectable.
    CREATE TABLE webhook_events (
      event_id     text PRIMARY KEY,
      type         text NOT NULL,
      payload      jsonb NOT NULL,
      received_at  timestamptz NOT NULL DEFAULT NOW(),
      processed_at timestamptz
    );
  `);
};

exports.down = (pgm) => {
  pgm.sql(`DROP TABLE webhook_events, idempotency_keys, payments;`);
};
