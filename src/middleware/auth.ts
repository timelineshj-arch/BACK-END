import { NextFunction, Request, Response } from "express";
import { verifyAccessToken } from "../utils/jwt";
import { ForbiddenError, UnauthorizedError } from "../utils/errors";
import { Permission } from "../types/permissions";
import {
  CachedAdminRecord,
  getCachedAdmin,
  setCachedAdmin,
} from "../utils/adminCache";
import { findAdminWithPermissionsById } from "../utils/adminLookup";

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
      const found = await findAdminWithPermissionsById(decoded.sub);
      if (!found || !found.record.isActive) {
        throw new UnauthorizedError("Account is inactive or no longer exists");
      }
      record = found.record;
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
