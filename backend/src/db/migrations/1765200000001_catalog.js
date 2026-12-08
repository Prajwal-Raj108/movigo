// Migration 1: users + catalog (movies, theatres, screens, physical seats, shows).
// Written as raw SQL on purpose, so the schema reads exactly like what Postgres runs.
// See docs/database.md for the reason behind every constraint and index.

exports.up = (pgm) => {
  pgm.sql(`
    -- Keeps updated_at correct on every UPDATE without relying on each query to set it.
    CREATE FUNCTION set_updated_at() RETURNS trigger AS $$
    BEGIN
      NEW.updated_at = NOW();
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;

    CREATE TABLE users (
      id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
      email         text NOT NULL UNIQUE CHECK (email = lower(email)),
      password_hash text NOT NULL,
      created_at    timestamptz NOT NULL DEFAULT NOW()
    );

    CREATE TABLE movies (
      id           integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      title        text NOT NULL,
      duration_min integer NOT NULL CHECK (duration_min > 0),
      language     text NOT NULL,
      genre        text NOT NULL,
      rating       text NOT NULL,          -- certificate: U, UA, A
      poster_url   text
    );

    CREATE TABLE theatres (
      id      integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      name    text NOT NULL,
      city    text NOT NULL,
      address text NOT NULL
    );
    CREATE INDEX theatres_city_idx ON theatres (city);

    CREATE TABLE screens (
      id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      theatre_id integer NOT NULL REFERENCES theatres (id),
      name       text NOT NULL,
      UNIQUE (theatre_id, name)
    );

    -- Physical seats: exist permanently, have NO booking status (that's per show).
    CREATE TABLE seats (
      id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      screen_id   integer NOT NULL REFERENCES screens (id),
      row_label   text NOT NULL,
      seat_number integer NOT NULL CHECK (seat_number > 0),
      category    text NOT NULL CHECK (category IN ('REGULAR', 'PREMIUM')),
      UNIQUE (screen_id, row_label, seat_number)
    );

    CREATE TABLE shows (
      id        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      movie_id  integer NOT NULL REFERENCES movies (id),
      screen_id integer NOT NULL REFERENCES screens (id),
      starts_at timestamptz NOT NULL,
      UNIQUE (screen_id, starts_at)
    );
    CREATE INDEX shows_movie_starts_idx ON shows (movie_id, starts_at);
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP TABLE shows, seats, screens, theatres, movies, users;
    DROP FUNCTION set_updated_at();
  `);
};
