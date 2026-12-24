import { Router } from "express";
import { authenticate, requirePermission } from "../middleware/auth";
import {
  dashboardOverviewController,
  dashboardRecentNotificationsController,
  dashboardRecentWorksController,
  dashboardSummaryController,
  dashboardUpcomingExpiriesController,
} from "../controllers/dashboard.controller";

const router = Router();

router.use(authenticate, requirePermission("dashboard.view"));

router.get("/overview", dashboardOverviewController);

router.get("/summary", dashboardSummaryController);
router.get("/recent-works", dashboardRecentWorksController);
router.get("/upcoming-expiries", dashboardUpcomingExpiriesController);
router.get("/recent-notifications", dashboardRecentNotificationsController);

export default router;
