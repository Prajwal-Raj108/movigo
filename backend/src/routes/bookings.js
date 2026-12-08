const { Router } = require("express");
const { validate } = require("../middleware/validate");
const { requireAuth } = require("../middleware/auth");
const { uuidIdParams } = require("./schemas");
const ctrl = require("../controllers/bookingController");

const router = Router();
router.use(requireAuth); // every booking endpoint needs a logged-in user
router.get("/", ctrl.listMine);
router.get("/:id", validate({ params: uuidIdParams }), ctrl.getOne);
router.delete("/:id/hold", validate({ params: uuidIdParams }), ctrl.releaseHold);
router.post("/:id/cancel", validate({ params: uuidIdParams }), ctrl.cancel);

module.exports = router;
