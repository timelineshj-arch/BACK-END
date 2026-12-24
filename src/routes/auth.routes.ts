import { Router } from "express";
import rateLimit from "express-rate-limit";
import { authenticate } from "../middleware/auth";
import { validateBody } from "../middleware/validate";
import {
  changePasswordSchema,
  loginSchema,
  updateProfileSchema,
} from "../validators/auth.validator";
import {
  changePasswordController,
  loginController,
  logoutController,
  meController,
  refreshController,
  updateProfileController,
} from "../controllers/auth.controller";

const router = Router();

const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: "RATE_LIMITED",
      message: "Too many authentication attempts. Please try again later.",
    },
  },
});

router.post("/login", authRateLimiter, validateBody(loginSchema), loginController);
router.post("/refresh", refreshController);
router.post("/logout", logoutController);
router.get("/me", authenticate, meController);
router.put(
  "/profile",
  authenticate,
  validateBody(updateProfileSchema),
  updateProfileController
);
router.put(
  "/change-password",
  authenticate,
  validateBody(changePasswordSchema),
  changePasswordController
);

export default router;
