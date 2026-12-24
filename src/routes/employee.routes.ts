import { Router } from "express";
import { authenticate, requirePermission } from "../middleware/auth";
import {
  validateBody,
  validateParams,
  validateQuery,
} from "../middleware/validate";
import {
  employeeIdParamSchema,
  listEmployeesQuerySchema,
  updateEmployeeSchema,
} from "../validators/employee.validator";
import {
  deleteEmployeeController,
  getEmployeeController,
  listEmployeesController,
  updateEmployeeController,
} from "../controllers/employee.controller";

const router = Router();

router.use(authenticate);

router.get(
  "/",
  requirePermission("employees.view"),
  validateQuery(listEmployeesQuerySchema),
  listEmployeesController
);

router.get(
  "/:id",
  requirePermission("employees.view"),
  validateParams(employeeIdParamSchema),
  getEmployeeController
);

router.put(
  "/:id",
  requirePermission("employees.edit"),
  validateParams(employeeIdParamSchema),
  validateBody(updateEmployeeSchema),
  updateEmployeeController
);

router.delete(
  "/:id",
  requirePermission("employees.delete"),
  validateParams(employeeIdParamSchema),
  deleteEmployeeController
);

export default router;
