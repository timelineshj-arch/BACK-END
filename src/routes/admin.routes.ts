import { Router } from "express";
import { authenticate, requireSuperAdmin } from "../middleware/auth";
import {
  validateBody,
  validateParams,
  validateQuery,
} from "../middleware/validate";
import {
  adminIdParamSchema,
  createAdminSchema,
  listAdminsQuerySchema,
  resetAdminPasswordSchema,
  updateAdminPermissionsSchema,
  updateAdminSchema,
  updateAdminStatusSchema,
} from "../validators/admin.validator";
import {
  createAdminController,
  deleteAdminController,
  getAdminController,
  listAdminsController,
  resetAdminPasswordController,
  updateAdminController,
  updateAdminPermissionsController,
  updateAdminStatusController,
} from "../controllers/admin.controller";

const router = Router();

router.use(authenticate, requireSuperAdmin);

router.get("/", validateQuery(listAdminsQuerySchema), listAdminsController);
router.post("/", validateBody(createAdminSchema), createAdminController);
router.get("/:id", validateParams(adminIdParamSchema), getAdminController);
router.put(
  "/:id",
  validateParams(adminIdParamSchema),
  validateBody(updateAdminSchema),
  updateAdminController
);
router.patch(
  "/:id/status",
  validateParams(adminIdParamSchema),
  validateBody(updateAdminStatusSchema),
  updateAdminStatusController
);
router.put(
  "/:id/permissions",
  validateParams(adminIdParamSchema),
  validateBody(updateAdminPermissionsSchema),
  updateAdminPermissionsController
);
router.post(
  "/:id/reset-password",
  validateParams(adminIdParamSchema),
  validateBody(resetAdminPasswordSchema),
  resetAdminPasswordController
);
router.delete("/:id", validateParams(adminIdParamSchema), deleteAdminController);

export default router;
