import { NextFunction, Request, Response } from "express";
import { env } from "../config/env";
import {
  ACCESS_COOKIE_NAME,
  CSRF_COOKIE_NAME,
  REFRESH_COOKIE_NAME,
} from "../middleware/auth";
import {
  changeOwnPassword,
  getCurrentAdmin,
  loginAdmin,
  logoutAdmin,
  refreshSession,
  SessionTokens,
  updateOwnProfile,
} from "../services/auth.service";
import { prisma } from "../config/prisma";
import { sendSuccess } from "../utils/response";

function setSessionCookies(res: Response, tokens: SessionTokens): void {
  const cookieBase = {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: "lax" as const,
    path: "/",
  };

  res.cookie(ACCESS_COOKIE_NAME, tokens.accessToken, {
    ...cookieBase,
    maxAge: tokens.accessMaxAgeMs,
  });

  res.cookie(REFRESH_COOKIE_NAME, tokens.refreshToken, {
    ...cookieBase,
    maxAge: tokens.refreshMaxAgeMs,
  });

  // Readable double-submit CSRF token cookie for Axios client
  res.cookie(CSRF_COOKIE_NAME, tokens.csrfToken, {
    httpOnly: false,
    secure: env.COOKIE_SECURE,
    sameSite: "lax" as const,
    path: "/",
    maxAge: tokens.refreshMaxAgeMs,
  });
}

function clearSessionCookies(res: Response): void {
  const cookieBase = {
    secure: env.COOKIE_SECURE,
    sameSite: "lax" as const,
    path: "/",
  };
  res.clearCookie(ACCESS_COOKIE_NAME, { ...cookieBase, httpOnly: true });
  res.clearCookie(REFRESH_COOKIE_NAME, { ...cookieBase, httpOnly: true });
  res.clearCookie(CSRF_COOKIE_NAME, { ...cookieBase, httpOnly: false });
}

export async function loginController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { email, password } = req.body as { email: string; password: string };
    const result = await loginAdmin(email, password, {
      userAgent: req.headers["user-agent"],
      ipAddress: req.ip,
    });

    setSessionCookies(res, result.tokens);
    sendSuccess(res, { admin: result.admin }, 200, "Logged in successfully");
  } catch (err) {
    next(err);
  }
}

export async function refreshController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const rawRefresh = req.cookies?.[REFRESH_COOKIE_NAME] as
      | string
      | undefined;
    const result = await refreshSession(rawRefresh, {
      userAgent: req.headers["user-agent"],
      ipAddress: req.ip,
    });
    setSessionCookies(res, result.tokens);
    sendSuccess(res, { admin: result.admin }, 200, "Session refreshed");
  } catch (err) {
    clearSessionCookies(res);
    next(err);
  }
}

export async function logoutController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const rawRefresh = req.cookies?.[REFRESH_COOKIE_NAME] as
      | string
      | undefined;
    await logoutAdmin(
      rawRefresh,
      req.admin ? { id: req.admin.id, email: req.admin.email } : undefined,
      req.ip
    );
    clearSessionCookies(res);
    sendSuccess(res, null, 200, "Logged out successfully");
  } catch (err) {
    next(err);
  }
}

export async function meController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const record = req.adminRecord;
    const admin = record
      ? {
          id: record.id,
          name: record.name,
          email: record.email,
          role: record.role,
          isActive: record.isActive,
          permissions: record.permissions,
          created_date: record.createdDate.toISOString(),
          updated_date: record.updatedDate.toISOString(),
          created_by: record.createdBy,
          latest_updated_by: record.latestUpdatedBy,
        }
      : await getCurrentAdmin(req.admin!.id);

    const canViewNotifs =
      admin.role === "SUPER_ADMIN" ||
      admin.permissions.includes("notifications.view");

    const unreadNotificationsCount = canViewNotifs
      ? await prisma.notification.count({
          where: { status: "ACTIVE", isRead: false },
        })
      : 0;

    sendSuccess(res, { admin, unreadNotificationsCount });
  } catch (err) {
    next(err);
  }
}

export async function updateProfileController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const updated = await updateOwnProfile(
      req.admin!.id,
      req.admin!.email,
      req.body,
      req.ip
    );
    sendSuccess(res, { admin: updated }, 200, "Profile updated successfully");
  } catch (err) {
    next(err);
  }
}

export async function changePasswordController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { currentPassword, newPassword } = req.body as {
      currentPassword: string;
      newPassword: string;
    };
    await changeOwnPassword(
      req.admin!.id,
      req.admin!.email,
      currentPassword,
      newPassword,
      req.ip
    );
    clearSessionCookies(res);
    sendSuccess(
      res,
      null,
      200,
      "Password changed successfully. Please log in again."
    );
  } catch (err) {
    next(err);
  }
}
