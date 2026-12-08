# Changelog

All notable changes, newest first. One entry per stage / meaningful step.

## [Unreleased]

### Stage 0 — Setup (2026-12-08)
- Installed PostgreSQL 16 (Homebrew), started as a background service.
- Created databases `ticketing_dev` (development) and `ticketing_test` (automated tests).
- Initialised git repository (`main` branch) with `.gitignore` (keeps `.env`, `node_modules` out).
- Created folder structure: `backend/src/{config,db,routes,controllers,services,middleware,jobs,utils}`, `backend/tests`, `docs/`.
- Added `.env.example` listing every environment variable the app will need.
- Wrote documentation: README, requirements, architecture, decisions (D-001…D-020),
  database, state machines, API, edge cases, payments, concepts, glossary,
  interview notes, review.
