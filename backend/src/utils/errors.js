// AppError = an expected error we throw on purpose (seat taken, not found, ...).
// The error handler turns it into { error: { code, message } } with the right status.
// Anything that is NOT an AppError is a bug → logged and returned as a generic 500.
class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const errors = {
  badRequest: (code, message, details) => new AppError(400, code, message, details),
  unauthorized: (message = "Authentication required") => new AppError(401, "UNAUTHORIZED", message),
  // Used for BOTH "doesn't exist" and "not yours" — see D-009.
  notFound: (message = "Not found") => new AppError(404, "NOT_FOUND", message),
  conflict: (code, message, details) => new AppError(409, code, message, details),
  unprocessable: (code, message, details) => new AppError(422, code, message, details),
};

module.exports = { AppError, ...errors };
