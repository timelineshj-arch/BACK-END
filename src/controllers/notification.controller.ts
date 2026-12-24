import { NextFunction, Request, Response } from "express";
import {
  getNotificationById,
  getNotificationsSummary,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from "../services/notification.service";
import { executeExpiryReminderJob } from "../jobs/expiryReminder.job";
import { sendSuccess } from "../utils/response";

export async function listNotificationsController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const query = req.query as unknown as Parameters<
      typeof listNotifications
    >[0];
    const result = await listNotifications(query);
    sendSuccess(res, result.items, 200, undefined, result.meta);
  } catch (err) {
    next(err);
  }
}

export async function notificationsSummaryController(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const summary = await getNotificationsSummary();
    sendSuccess(res, summary);
  } catch (err) {
    next(err);
  }
}

export async function getNotificationController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const item = await getNotificationById(String(req.params.id));
    sendSuccess(res, item);
  } catch (err) {
    next(err);
  }
}

export async function markNotificationReadController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const item = await markNotificationRead(req.admin!, String(req.params.id));
    sendSuccess(res, item, 200, "Notification marked as read");
  } catch (err) {
    next(err);
  }
}

export async function markAllNotificationsReadController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await markAllNotificationsRead(req.admin!);
    sendSuccess(res, result, 200, "All notifications marked as read");
  } catch (err) {
    next(err);
  }
}

export async function runExpiryCheckController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await executeExpiryReminderJob(req.admin!.email);
    sendSuccess(res, result, 200, "Expiry check executed");
  } catch (err) {
    next(err);
  }
}
