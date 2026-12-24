import { Router } from "express";
import { authenticate, requirePermission } from "../middleware/auth";
import { validateParams, validateQuery } from "../middleware/validate";
import {
  listNotificationsQuerySchema,
  notificationIdParamSchema,
} from "../validators/notification.validator";
import {
  getNotificationController,
  listNotificationsController,
  markAllNotificationsReadController,
  markNotificationReadController,
  notificationsSummaryController,
  runExpiryCheckController,
} from "../controllers/notification.controller";

const router = Router();

router.use(authenticate);

router.get(
  "/",
  requirePermission("notifications.view"),
  validateQuery(listNotificationsQuerySchema),
  listNotificationsController
);

router.get(
  "/summary",
  requirePermission("notifications.view"),
  notificationsSummaryController
);

router.patch(
  "/read-all",
  requirePermission("notifications.manage"),
  markAllNotificationsReadController
);

router.post(
  "/run-check",
  requirePermission("notifications.manage"),
  runExpiryCheckController
);

router.get(
  "/:id",
  requirePermission("notifications.view"),
  validateParams(notificationIdParamSchema),
  getNotificationController
);

router.patch(
  "/:id/read",
  requirePermission("notifications.manage"),
  validateParams(notificationIdParamSchema),
  markNotificationReadController
);

export default router;
