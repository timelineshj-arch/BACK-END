import { NextFunction, Request, Response } from "express";
import { prisma } from "../config/prisma";
import { verifyAccessToken } from "../utils/jwt";
import { ForbiddenError, UnauthorizedError } from "../utils/errors";
import { ALL_PERMISSIONS, Permission } from "../types/permissions";
import {
  CachedAdminRecord,
  getCachedAdmin,
  setCachedAdmin,
} from "../utils/adminCache";

export const ACCESS_COOKIE_NAME = "tbs_access_token";
export const REFRESH_COOKIE_NAME = "tbs_refresh_token";
export const CSRF_COOKIE_NAME = "tbs_csrf_token";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      adminRecord?: CachedAdminRecord;
    }
  }
}

export async function authenticate(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const cookieToken = req.cookies?.[ACCESS_COOKIE_NAME] as
      | string
      | undefined;
    const authHeader = req.headers.authorization;
    const bearerToken =
      authHeader && authHeader.startsWith("Bearer ")
        ? authHeader.slice(7).trim()
        : undefined;

    const token = cookieToken || bearerToken;
    if (!token) {
      throw new UnauthorizedError("Authentication required");
    }

    const decoded = verifyAccessToken(token);

    let record = getCachedAdmin(decoded.sub);
    if (!record) {
      const admin = await prisma.admin.findUnique({
        where: { id: decoded.sub },
        include: { permissions: { select: { permission: true } } },
      });

      if (!admin || !admin.isActive) {
        throw new UnauthorizedError("Account is inactive or no longer exists");
      }

      const permissions: Permission[] =
        admin.role === "SUPER_ADMIN"
          ? [...ALL_PERMISSIONS]
          : admin.permissions.map((p) => p.permission as Permission);

      record = {
        id: admin.id,
        name: admin.name,
        email: admin.email,
        role: admin.role,
        isActive: admin.isActive,
        permissions,
        createdDate: admin.createdDate,
        updatedDate: admin.updatedDate,
        createdBy: admin.createdBy,
        latestUpdatedBy: admin.latestUpdatedBy,
      };
      setCachedAdmin(record);
    }

    if (!record.isActive) {
      throw new UnauthorizedError("Account is inactive or no longer exists");
    }

    req.adminRecord = record;
    req.admin = {
      id: record.id,
      name: record.name,
      email: record.email,
      role: record.role,
      permissions: record.permissions,
    };

    next();
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      next(err);
      return;
    }
    next(new UnauthorizedError("Invalid or expired authentication session"));
  }
}

export function verifyCsrf(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  const safeMethods = new Set(["GET", "HEAD", "OPTIONS"]);
  if (safeMethods.has(req.method)) {
    next();
    return;
  }

  const hasSessionCookie = Boolean(
    req.cookies?.[ACCESS_COOKIE_NAME] || req.cookies?.[REFRESH_COOKIE_NAME]
  );
  if (!hasSessionCookie) {
    next();
    return;
  }

  const csrfCookie = req.cookies?.[CSRF_COOKIE_NAME] as string | undefined;
  const csrfHeader = req.headers["x-csrf-token"] as string | undefined;
  const requestedWith = req.headers["x-requested-with"] as string | undefined;

  if (csrfCookie && csrfHeader && csrfCookie === csrfHeader) {
    next();
    return;
  }

  if (requestedWith === "XMLHttpRequest") {
    next();
    return;
  }

  next(new ForbiddenError("Invalid CSRF token"));
}

export function requireSuperAdmin(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  if (!req.admin) {
    next(new UnauthorizedError("Authentication required"));
    return;
  }
  if (req.admin.role !== "SUPER_ADMIN") {
    next(new ForbiddenError("Super Admin access required"));
    return;
  }
  next();
}

export function requirePermission(permission: Permission) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.admin) {
      next(new UnauthorizedError("Authentication required"));
      return;
    }
    if (req.admin.role === "SUPER_ADMIN") {
      next();
      return;
    }
    if (!req.admin.permissions.includes(permission)) {
      next(new ForbiddenError(`Missing required permission: ${permission}`));
      return;
    }
    next();
  };
}

export function requireAnyPermission(...permissions: Permission[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.admin) {
      next(new UnauthorizedError("Authentication required"));
      return;
    }
    if (req.admin.role === "SUPER_ADMIN") {
      next();
      return;
    }
    const allowed = permissions.some((perm) =>
      req.admin!.permissions.includes(perm)
    );
    if (!allowed) {
      next(new ForbiddenError("Insufficient permissions"));
      return;
    }
    next();
  };
}
