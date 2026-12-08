// Idempotency: a repeated request (double-click, retry after a lost response, two tabs)
// must not perform the action twice (D-008).
//
// The client generates ONE UUID per user action and sends it on every attempt:
//   Idempotency-Key: 3f1c...   (same key = same action again)
//
// Server:
//   1. INSERT (user_id, key) as IN_PROGRESS. The UNIQUE(user_id, key) constraint decides
//      who is first — even for two identical requests arriving at the same instant.
//   2. Insert succeeded → first time → run the handler; save its response with the key.
//   3. Insert conflicted → seen before:
//        - different body with the same key → 422 (client bug)
//        - still IN_PROGRESS → 409, retry shortly
//        - COMPLETED → replay the saved response (same status + body), no new action.
//   5xx responses are not saved (the key is deleted) so the client can safely retry.
const crypto = require("crypto");
const db = require("../db/pool");
const logger = require("../utils/logger");
const { isUuid } = require("../routes/schemas");
const { badRequest, conflict, unprocessable } = require("../utils/errors");

function idempotent(endpoint) {
  return async (req, res, next) => {
    const key = req.get("idempotency-key");
    if (!key || !isUuid(key)) {
      throw badRequest("IDEMPOTENCY_KEY_REQUIRED", "Header Idempotency-Key (a UUID) is required");
    }
    const userId = req.user.id;
    const requestHash = crypto
      .createHash("sha256")
      .update(JSON.stringify({ method: req.method, path: req.originalUrl, body: req.body }))
      .digest("hex");

    const inserted = await db.query(
      `INSERT INTO idempotency_keys (user_id, key, endpoint, request_hash, status)
       VALUES ($1, $2, $3, $4, 'IN_PROGRESS')
       ON CONFLICT (user_id, key) DO NOTHING
       RETURNING id`,
      [userId, key, endpoint, requestHash]
    );

    if (inserted.rowCount === 0) {
      const { rows } = await db.query(
        "SELECT request_hash, status, response_code, response_body FROM idempotency_keys WHERE user_id = $1 AND key = $2",
        [userId, key]
      );
      const saved = rows[0];
      if (!saved || saved.status === "IN_PROGRESS") {
        throw conflict("REQUEST_IN_PROGRESS", "The same request is still being processed, retry shortly");
      }
      if (saved.request_hash !== requestHash) {
        throw unprocessable("IDEMPOTENCY_KEY_REUSED", "This Idempotency-Key was used for a different request");
      }
      res.set("Idempotent-Replayed", "true");
      return res.status(saved.response_code).json(saved.response_body);
    }

    // First time: let the handler run, but intercept res.json to save the response
    // BEFORE it is sent, so a retry that arrives right after sees COMPLETED.
    const keyId = inserted.rows[0].id;
    const originalJson = res.json.bind(res);
    res.json = (body) => {
      res.json = originalJson;
      const status = res.statusCode;
      const save =
        status >= 500
          ? db.query("DELETE FROM idempotency_keys WHERE id = $1", [keyId])
          : db.query(
              `UPDATE idempotency_keys SET status = 'COMPLETED', response_code = $2, response_body = $3
               WHERE id = $1`,
              [keyId, status, body]
            );
      save
        .catch((err) => logger.error({ err, keyId }, "Failed to save idempotency result"))
        .finally(() => originalJson(body));
      return res;
    };
    next();
  };
}

module.exports = { idempotent };
