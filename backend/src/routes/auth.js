const { Router } = require("express");
const { z } = require("zod");
const { validate } = require("../middleware/validate");
const { requireAuth } = require("../middleware/auth");
const { authLimiter } = require("../middleware/rateLimit");
const ctrl = require("../controllers/authController");

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
// bcrypt only uses the first 72 bytes of a password, so longer ones are rejected.
const password = z.string().min(8, "Password must be at least 8 characters").max(72);

const registerSchema = z.object({ name: z.string().trim().min(1).max(100), email, password });
const loginSchema = z.object({ email, password: z.string().min(1).max(72) });

const router = Router();
router.post("/register", authLimiter, validate({ body: registerSchema }), ctrl.register);
router.post("/login", authLimiter, validate({ body: loginSchema }), ctrl.login);
router.get("/me", requireAuth, ctrl.me);

module.exports = router;
