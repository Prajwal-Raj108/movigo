const { Router } = require("express");
const { validate } = require("../middleware/validate");
const { intIdParams } = require("./schemas");
const catalog = require("../controllers/catalogController");

const router = Router();
router.get("/:id", validate({ params: intIdParams }), catalog.getShow);
router.get("/:id/seats", validate({ params: intIdParams }), catalog.getSeatMap);

module.exports = router;
