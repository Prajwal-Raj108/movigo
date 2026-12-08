// Shared zod schemas for URL params.
const { z } = require("zod");

// Integer ids in the URL (movies, shows). Max = Postgres integer limit.
const intIdParams = z.object({ id: z.coerce.number().int().positive().max(2147483647) });
// UUID ids in the URL (bookings). A malformed id is a 404, not a 400: from the outside,
// "not a valid id" and "no such booking" should look the same.
const uuidIdParams = z.object({ id: z.string() });
const isUuid = (s) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

module.exports = { intIdParams, uuidIdParams, isUuid };
