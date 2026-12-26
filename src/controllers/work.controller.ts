import { NextFunction, Request, Response } from "express";
import {
  completeWork,
  createWork,
  getWorkById,
  getWorkHistory,
  listWorks,
  listWorksSections,
  migrateLocalWorks,
  softDeleteWork,
  updateWork,
  updateWorkStatus,
} from "../services/work.service";
import { sendSuccess } from "../utils/response";

export async function listWorksController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const query = req.query as unknown as Parameters<typeof listWorks>[0];
    const result = await listWorks(query);
    sendSuccess(res, result.items, 200, undefined, result.meta);
  } catch (err) {
    next(err);
  }
}

export async function listWorksSectionsController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const query = req.query as unknown as Parameters<typeof listWorksSections>[0];
    const result = await listWorksSections(query);
    sendSuccess(res, result);
  } catch (err) {
    next(err);
  }
}

export async function getWorkController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const work = await getWorkById(String(req.params.id));
    sendSuccess(res, work);
  } catch (err) {
    next(err);
  }
}

export async function createWorkController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const work = await createWork(req.admin!, req.body, req.ip);
    sendSuccess(res, work, 201, "Work created successfully");
  } catch (err) {
    next(err);
  }
}

export async function migrateLocalWorksController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await migrateLocalWorks(
      req.admin!,
      req.body.works,
      req.ip
    );
    sendSuccess(res, result, 200, "Local works migration completed");
  } catch (err) {
    next(err);
  }
}

export async function updateWorkController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const work = await updateWork(
      req.admin!,
      String(req.params.id),
      req.body,
      req.ip
    );
    sendSuccess(res, work, 200, "Work updated successfully");
  } catch (err) {
    next(err);
  }
}

export async function completeWorkController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const work = await completeWork(req.admin!, String(req.params.id), req.ip);
    sendSuccess(res, work, 200, "Work marked as complete");
  } catch (err) {
    next(err);
  }
}

export async function updateWorkStatusController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const work = await updateWorkStatus(
      req.admin!,
      String(req.params.id),
      req.body.status,
      req.ip
    );
    sendSuccess(res, work, 200, "Work status updated successfully");
  } catch (err) {
    next(err);
  }
}

export async function deleteWorkController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    await softDeleteWork(req.admin!, String(req.params.id), req.ip);
    sendSuccess(res, null, 200, "Work deleted successfully");
  } catch (err) {
    next(err);
  }
}

export async function getWorkHistoryController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const history = await getWorkHistory(String(req.params.id));
    sendSuccess(res, history);
  } catch (err) {
    next(err);
  }
}
