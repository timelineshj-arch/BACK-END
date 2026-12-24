import { NextFunction, Request, Response } from "express";
import {
  getEmployeeDetails,
  listEmployees,
  softDeleteEmployee,
  updateEmployee,
} from "../services/employee.service";
import { sendSuccess } from "../utils/response";

export async function listEmployeesController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const query = req.query as unknown as Parameters<typeof listEmployees>[0];
    const result = await listEmployees(query);
    sendSuccess(res, result.items, 200, undefined, result.meta);
  } catch (err) {
    next(err);
  }
}

export async function getEmployeeController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const data = await getEmployeeDetails(String(req.params.id));
    sendSuccess(res, data);
  } catch (err) {
    next(err);
  }
}

export async function updateEmployeeController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const updated = await updateEmployee(
      req.admin!,
      String(req.params.id),
      req.body,
      req.ip
    );
    sendSuccess(res, updated, 200, "Employee updated successfully");
  } catch (err) {
    next(err);
  }
}

export async function deleteEmployeeController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    await softDeleteEmployee(req.admin!, String(req.params.id), req.ip);
    sendSuccess(res, null, 200, "Employee archived successfully");
  } catch (err) {
    next(err);
  }
}
