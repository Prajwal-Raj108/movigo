-- Proof step after the race test (k6 shows the HTTP side; the database proves the outcome).
--   Docker:  docker compose exec -T postgres psql -U marquee -d marquee < loadtest/check-double-bookings.sql
--   Local:   psql ticketing_load < loadtest/check-double-bookings.sql
--
-- "Active" booking = CONFIRMED, or PAYMENT_PENDING with its hold still running.

\echo '1. Seats that belong to MORE THAN ONE active booking (must be 0):'
SELECT count(*) AS double_booked_seats FROM (
  SELECT bs.show_seat_id
  FROM booking_seats bs
  JOIN bookings b ON b.id = bs.booking_id
  WHERE b.status = 'CONFIRMED' OR (b.status = 'PAYMENT_PENDING' AND b.expires_at > NOW())
  GROUP BY bs.show_seat_id
  HAVING count(*) > 1
) t;

\echo '2. Active bookings that do NOT own all of their seats (partial holds, must be 0):'
SELECT count(*) AS partial_bookings FROM (
  SELECT b.id
  FROM bookings b
  JOIN booking_seats bs ON bs.booking_id = b.id
  JOIN show_seats ss ON ss.id = bs.show_seat_id
  WHERE b.status = 'CONFIRMED' OR (b.status = 'PAYMENT_PENDING' AND b.expires_at > NOW())
  GROUP BY b.id
  HAVING bool_or(ss.booking_id IS DISTINCT FROM b.id)
) t;

\echo '3. Seats whose row says HELD/BOOKED but no active booking owns them (must be 0):'
SELECT count(*) AS orphan_seats
FROM show_seats ss
WHERE ss.status IN ('HELD', 'BOOKED')
  AND (ss.status = 'BOOKED' OR ss.hold_expires_at > NOW())
  AND NOT EXISTS (
    SELECT 1 FROM bookings b
    WHERE b.id = ss.booking_id
      AND (b.status = 'CONFIRMED' OR (b.status = 'PAYMENT_PENDING' AND b.expires_at > NOW()))
  );

\echo '4. Active bookings per show in the last 10 minutes (winners of the race):'
SELECT b.show_id, count(*) AS active_bookings, sum(cardinality(seats)) AS seats_held
FROM (
  SELECT b.id, b.show_id, array_agg(bs.show_seat_id) AS seats
  FROM bookings b JOIN booking_seats bs ON bs.booking_id = b.id
  WHERE b.created_at > NOW() - interval '10 minutes'
    AND (b.status = 'CONFIRMED' OR (b.status = 'PAYMENT_PENDING' AND b.expires_at > NOW()))
  GROUP BY b.id
) b
GROUP BY b.show_id;
