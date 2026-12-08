// Validates request parts with zod schemas BEFORE the controller runs.
// Parsed (cleaned, type-converted) values go to req.valid.{body,params,query};
// controllers read only from req.valid, never from raw req.body.
// Invalid input → ZodError → error handler → 400 VALIDATION_ERROR.
function validate(schemas) {
  return (req, res, next) => {
    req.valid = {};
    for (const part of ["params", "query", "body"]) {
      if (schemas[part]) req.valid[part] = schemas[part].parse(req[part] ?? {});
    }
    next();
  };
}

module.exports = { validate };
