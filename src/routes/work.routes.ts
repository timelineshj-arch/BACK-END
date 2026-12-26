import { Router } from "express";
import { authenticate, requirePermission } from "../middleware/auth";
import {
  validateBody,
  validateParams,
  validateQuery,
} from "../middleware/validate";
import {
  createWorkSchema,
  listWorksQuerySchema,
  listWorksSectionsQuerySchema,
  migrateLocalWorksSchema,
  updateWorkSchema,
  updateWorkStatusSchema,
  workIdParamSchema,
} from "../validators/work.validator";
import {
  completeWorkController,
  createWorkController,
  deleteWorkController,
  getWorkController,
  getWorkHistoryController,
  listWorksController,
  listWorksSectionsController,
  migrateLocalWorksController,
  updateWorkController,
  updateWorkStatusController,
} from "../controllers/work.controller";

const router = Router();

router.use(authenticate);

router.get(
  "/",
  requirePermission("works.view"),
  validateQuery(listWorksQuerySchema),
  listWorksController
);

router.get(
  "/sections",
  requirePermission("works.view"),
  validateQuery(listWorksSectionsQuerySchema),
  listWorksSectionsController
);

router.post(
  "/",
  requirePermission("works.create"),
  validateBody(createWorkSchema),
  createWorkController
);

router.post(
  "/migrate-local",
  requirePermission("works.create"),
  validateBody(migrateLocalWorksSchema),
  migrateLocalWorksController
);

router.get(
  "/:id",
  requirePermission("works.view"),
  validateParams(workIdParamSchema),
  getWorkController
);

router.put(
  "/:id",
  requirePermission("works.edit"),
  validateParams(workIdParamSchema),
  validateBody(updateWorkSchema),
  updateWorkController
);

router.delete(
  "/:id",
  requirePermission("works.delete"),
  validateParams(workIdParamSchema),
  deleteWorkController
);

router.post(
  "/:id/complete",
  requirePermission("works.complete"),
  validateParams(workIdParamSchema),
  completeWorkController
);

router.patch(
  "/:id/status",
  requirePermission("works.update_status"),
  validateParams(workIdParamSchema),
  validateBody(updateWorkStatusSchema),
  updateWorkStatusController
);

router.get(
  "/:id/history",
  requirePermission("works.view"),
  validateParams(workIdParamSchema),
  getWorkHistoryController
);

export default router;
