// Authentication middleware: "who are you?"
// Reads `Authorization: Bearer <JWT>`, verifies signature + expiry, sets req.user = { id }.
// Every later query uses req.user.id — the user id NEVER comes from the request body (D-009).
const jwt = require("jsonwebtoken");
const config = require("../config");
const { unauthorized } = require("../utils/errors");

function signToken(userId) {
  return jwt.sign({ sub: userId }, config.jwt.secret, {
    algorithm: "HS256",
    expiresIn: config.jwt.expiresIn,
  });
}

function requireAuth(req, res, next) {
  const header = req.get("authorization") || "";
  const [scheme, token] = header.split(" ");
  if (scheme !== "Bearer" || !token) throw unauthorized();
  try {
    // algorithms pinned: never let the token itself choose how it is verified.
    const payload = jwt.verify(token, config.jwt.secret, { algorithms: ["HS256"] });
    req.user = { id: payload.sub };
  } catch {
    throw unauthorized("Invalid or expired token");
  }
  next();
}

module.exports = { signToken, requireAuth };
