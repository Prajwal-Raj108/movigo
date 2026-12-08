const { Router } = require("express");
const { z } = require("zod");
const { validate } = require("../middleware/validate");
const { intIdParams } = require("./schemas");
const ctrl = require("../controllers/catalogController");

const showsQuery = z.object({
  date: z.iso.date().optional(), // YYYY-MM-DD, interpreted as an IST calendar day
  city: z.string().trim().min(1).max(50).optional(),
});

const router = Router();
router.get("/", ctrl.listMovies);
router.get("/:id", validate({ params: intIdParams }), ctrl.getMovie);
router.get("/:id/shows", validate({ params: intIdParams, query: showsQuery }), ctrl.listShowsForMovie);

module.exports = router;
