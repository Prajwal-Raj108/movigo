// Business logic for accounts: register, login, profile.
const bcrypt = require("bcrypt");
const db = require("../db/pool");
const { signToken } = require("../middleware/auth");
const { conflict, unauthorized, notFound } = require("../utils/errors");

const BCRYPT_ROUNDS = 10; // cost factor: 2^10 rounds ≈ tens of ms per hash — slow for attackers
// A real bcrypt hash, computed once at startup. Used when the email doesn't exist so that
// login takes the same time either way (otherwise response time reveals which emails exist).
const DUMMY_HASH = bcrypt.hashSync("timing-equalizer-not-a-real-password", BCRYPT_ROUNDS);

const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email, createdAt: u.created_at });

async function register({ name, email, password }) {
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  try {
    const { rows } = await db.query(
      `INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3)
       RETURNING id, name, email, created_at`,
      [name, email, passwordHash]
    );
    return { user: publicUser(rows[0]), token: signToken(rows[0].id) };
  } catch (err) {
    // 23505 = unique_violation. The UNIQUE constraint decides, not a SELECT before INSERT
    // (that would be a check-then-act race between two sign-ups with the same email).
    if (err.code === "23505") throw conflict("EMAIL_TAKEN", "An account with this email already exists");
    throw err;
  }
}

async function login({ email, password }) {
  const { rows } = await db.query("SELECT id, name, email, password_hash, created_at FROM users WHERE email = $1", [
    email,
  ]);
  const user = rows[0];
  const ok = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);
  // Same error for "no such email" and "wrong password" → can't probe which emails exist.
  if (!user || !ok) throw unauthorized("Invalid email or password");
  return { user: publicUser(user), token: signToken(user.id) };
}

async function getMe(userId) {
  const { rows } = await db.query("SELECT id, name, email, created_at FROM users WHERE id = $1", [userId]);
  if (!rows[0]) throw notFound("User not found");
  return publicUser(rows[0]);
}

module.exports = { register, login, getMe };
