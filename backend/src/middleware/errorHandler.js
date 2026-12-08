// Central error handling: every error in any route ends up here, so all errors share
// one format: { error: { code, message, details? } }.
// Express 5 forwards errors thrown in async handlers here automatically.
const { ZodError } = require("zod");
const { AppError } = require("../utils/errors");
const logger = require("../utils/logger");

function notFoundRoute(req, res) {
  res.status(404).json({ error: { code: "ROUTE_NOT_FOUND", message: `No route ${req.method} ${req.path}` } });
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err instanceof AppError) {
    const body = { code: err.code, message: err.message };
    if (err.details) body.details = err.details;
    return res.status(err.status).json({ error: body });
  }
  if (err instanceof ZodError) {
    return res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid request",
        details: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      },
    });
  }
  // Malformed JSON body (thrown by express.json()).
  if (err.type === "entity.parse.failed") {
    return res.status(400).json({ error: { code: "INVALID_JSON", message: "Request body is not valid JSON" } });
  }
  // Unknown error = bug. Log details server-side, reveal nothing internal to the client.
  logger.error({ err, path: req.path }, "Unhandled error");
  return res.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Something went wrong" } });
}

module.exports = { notFoundRoute, errorHandler };
