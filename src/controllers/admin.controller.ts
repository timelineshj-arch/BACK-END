import { NextFunction, Request, Response } from "express";
import {
  createNormalAdmin,
  deleteNormalAdmin,
  getAdminById,
  listAdmins,
  resetAdminPassword,
  updateAdmin,
  updateAdminPermissions,
  updateAdminStatus,
} from "../services/admin.service";
import { sendSuccess } from "../utils/response";

export async function listAdminsController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const query = req.query as unknown as {
      search: string;
      status: "all" | "active" | "inactive";
      page: number;
      limit: number;
    };
    const result = await listAdmins(query);
    sendSuccess(res, result.items, 200, undefined, result.meta);
  } catch (err) {
    next(err);
  }
}

export async function getAdminController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const admin = await getAdminById(String(req.params.id));
    sendSuccess(res, admin);
  } catch (err) {
    next(err);
  }
}

export async function createAdminController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const created = await createNormalAdmin(req.admin!, req.body, req.ip);
    sendSuccess(res, created, 201, "Admin created successfully");
  } catch (err) {
    next(err);
  }
}

export async function updateAdminController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const updated = await updateAdmin(
      req.admin!,
      String(req.params.id),
      req.body,
      req.ip
    );
    sendSuccess(res, updated, 200, "Admin updated successfully");
  } catch (err) {
    next(err);
  }
}

export async function updateAdminStatusController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { isActive } = req.body as { isActive: boolean };
    const updated = await updateAdminStatus(
      req.admin!,
      String(req.params.id),
      isActive,
      req.ip
    );
    sendSuccess(
      res,
      updated,
      200,
      isActive ? "Admin activated successfully" : "Admin deactivated successfully"
    );
  } catch (err) {
    next(err);
  }
}

export async function updateAdminPermissionsController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const updated = await updateAdminPermissions(
      req.admin!,
      String(req.params.id),
      req.body.permissions,
      req.ip
    );
    sendSuccess(res, updated, 200, "Permissions updated successfully");
  } catch (err) {
    next(err);
  }
}

export async function resetAdminPasswordController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    await resetAdminPassword(
      req.admin!,
      String(req.params.id),
      req.body.newPassword,
      req.ip
    );
    sendSuccess(res, null, 200, "Admin password reset successfully");
  } catch (err) {
    next(err);
  }
}

export async function deleteAdminController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    await deleteNormalAdmin(req.admin!, String(req.params.id), req.ip);
    sendSuccess(res, null, 200, "Admin deleted successfully");
  } catch (err) {
    next(err);
  }
}
