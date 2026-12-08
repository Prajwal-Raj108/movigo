# Changelog

All notable changes, newest first. One entry per stage / meaningful step.

## [Unreleased]

### Stage 1 — Backend core (2026-12-08)
- Backend skeleton: Express 5, zod-validated config, pg pool + transactions, helmet, CORS,
  pino logging, central error handler (`{ error: { code, message } }`), `/api/health`.
- Migrations for all 12 tables (incl. payments, idempotency, webhooks for stage 2); status
  consistency CHECK, partial UNIQUE "one pending hold per user per show", updated_at triggers.
- Seed script: 5 movies, 3 theatres, 6 screens × 120 seats, 54 shows, demo user.
- Auth: register, login, me (bcrypt, JWT; identical errors for unknown email / wrong password).
- Catalog: movies, shows (IST date + city filters), show details, seat map with lazy expiry.
- Atomic multi-seat holds: one transaction, sorted locking, conditional UPDATE, all or none.
- Idempotency keys on holds; release hold; my bookings; cancel (60-min cutoff); ownership → 404.
- Cleanup job (30 s, SKIP LOCKED); rate limiting (API, auth, holds).
- 33 tests incl. 50-user race, deadlock, idempotency, IDOR; verified against broken code.
- Docs: decisions D-021..D-039, database, API, state machines, edge cases, concepts §27–31.

### Stage 0 — Setup (2026-12-08)
- Installed PostgreSQL 16 (Homebrew), started as a background service.
- Created databases `ticketing_dev` (development) and `ticketing_test` (automated tests).
- Initialised git repository (`main` branch) with `.gitignore` (keeps `.env`, `node_modules` out).
- Created folder structure: `backend/src/{config,db,routes,controllers,services,middleware,jobs,utils}`, `backend/tests`, `docs/`.
- Added `.env.example` listing every environment variable the app will need.
- Wrote documentation: README, requirements, architecture, decisions (D-001…D-020),
  database, state machines, API, edge cases, payments, concepts, glossary,
  interview notes, review.
