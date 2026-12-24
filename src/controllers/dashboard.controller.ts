import { NextFunction, Request, Response } from "express";
import {
  getDashboardOverview,
  getDashboardRecentNotifications,
  getDashboardRecentWorks,
  getDashboardSummary,
  getDashboardUpcomingExpiries,
} from "../services/dashboard.service";
import { sendSuccess } from "../utils/response";

export async function dashboardOverviewController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const data = await getDashboardOverview(req.admin!);
    sendSuccess(res, data);
  } catch (err) {
    next(err);
  }
}

export async function dashboardSummaryController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const data = await getDashboardSummary(req.admin!);
    sendSuccess(res, data);
  } catch (err) {
    next(err);
  }
}

export async function dashboardRecentWorksController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const data = await getDashboardRecentWorks(req.admin!);
    sendSuccess(res, data);
  } catch (err) {
    next(err);
  }
}

export async function dashboardUpcomingExpiriesController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const data = await getDashboardUpcomingExpiries(req.admin!);
    sendSuccess(res, data);
  } catch (err) {
    next(err);
  }
}

export async function dashboardRecentNotificationsController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const data = await getDashboardRecentNotifications(req.admin!);
    sendSuccess(res, data);
  } catch (err) {
    next(err);
  }
}
