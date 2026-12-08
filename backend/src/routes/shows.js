const { Router } = require("express");
const { z } = require("zod");
const { validate } = require("../middleware/validate");
const { requireAuth } = require("../middleware/auth");
const { idempotent } = require("../middleware/idempotency");
const { holdLimiter } = require("../middleware/rateLimit");
const { intIdParams } = require("./schemas");
const catalog = require("../controllers/catalogController");
const bookings = require("../controllers/bookingController");

// Shape check only; the business limit (max seats per booking) is enforced in holdService.
const holdBody = z.object({
  seatIds: z.array(z.number().int().positive()).min(1, "Select at least one seat").max(50),
});

const router = Router();
router.get("/:id", validate({ params: intIdParams }), catalog.getShow);
router.get("/:id/seats", validate({ params: intIdParams }), catalog.getSeatMap);

// Order matters: who are you → not too many → is the input valid → seen this action? → do it.
router.post(
  "/:id/holds",
  requireAuth,
  holdLimiter,
  validate({ params: intIdParams, body: holdBody }),
  idempotent("create-hold"),
  bookings.createHold
);

module.exports = router;
