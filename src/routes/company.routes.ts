import { Router } from "express";
import {
  authenticate,
  requireAnyPermission,
  requirePermission,
} from "../middleware/auth";
import {
  validateBody,
  validateParams,
  validateQuery,
} from "../middleware/validate";
import {
  additionalFieldInputSchema,
  additionalFieldParamsSchema,
  companyIdParamSchema,
  createCompanySchema,
  listCompaniesQuerySchema,
  ownerInputSchema,
  ownerParamsSchema,
  updateAdditionalFieldSchema,
  updateCompanySchema,
  updateEChannelDatesSchema,
} from "../validators/company.validator";
import {
  createEmployeeSchema,
  listEmployeesQuerySchema,
} from "../validators/employee.validator";
import {
  addCompanyAdditionalFieldController,
  addCompanyOwnerController,
  createCompanyController,
  createCompanyEmployeeController,
  deleteCompanyAdditionalFieldController,
  deleteCompanyController,
  deleteCompanyOwnerController,
  getCompanyController,
  listCompaniesController,
  listCompanyAdditionalFieldsController,
  listCompanyDropdownController,
  listCompanyEmployeesController,
  listCompanyOwnersController,
  revealCompanyAdditionalFieldController,
  updateCompanyAdditionalFieldController,
  updateCompanyController,
  updateCompanyEChannelDatesController,
  updateCompanyOwnerController,
} from "../controllers/company.controller";

const router = Router();

router.use(authenticate);

// Lightweight dropdown options for Work Tracker & Employee filtering
router.get(
  "/dropdown",
  requireAnyPermission(
    "companies.view",
    "works.view",
    "works.create",
    "works.edit",
    "employees.view",
    "employees.create"
  ),
  listCompanyDropdownController
);

router.get(
  "/",
  requirePermission("companies.view"),
  validateQuery(listCompaniesQuerySchema),
  listCompaniesController
);

router.post(
  "/",
  requirePermission("companies.create"),
  validateBody(createCompanySchema),
  createCompanyController
);

router.get(
  "/:id",
  requirePermission("companies.view"),
  validateParams(companyIdParamSchema),
  getCompanyController
);

router.put(
  "/:id",
  requirePermission("companies.edit"),
  validateParams(companyIdParamSchema),
  validateBody(updateCompanySchema),
  updateCompanyController
);

router.patch(
  "/:id/e-channel-dates",
  requireAnyPermission("companies.edit", "documents.upload"),
  validateParams(companyIdParamSchema),
  validateBody(updateEChannelDatesSchema),
  updateCompanyEChannelDatesController
);

router.delete(
  "/:id",
  requirePermission("companies.delete"),
  validateParams(companyIdParamSchema),
  deleteCompanyController
);

// Company Owners
router.get(
  "/:id/owners",
  requirePermission("companies.view"),
  validateParams(companyIdParamSchema),
  listCompanyOwnersController
);
router.post(
  "/:id/owners",
  requirePermission("company_owners.manage"),
  validateParams(companyIdParamSchema),
  validateBody(ownerInputSchema),
  addCompanyOwnerController
);
router.put(
  "/:id/owners/:ownerId",
  requirePermission("company_owners.manage"),
  validateParams(ownerParamsSchema),
  validateBody(ownerInputSchema),
  updateCompanyOwnerController
);
router.delete(
  "/:id/owners/:ownerId",
  requirePermission("company_owners.manage"),
  validateParams(ownerParamsSchema),
  deleteCompanyOwnerController
);

// Company Additional Fields
router.get(
  "/:id/additional-fields",
  requirePermission("companies.view"),
  validateParams(companyIdParamSchema),
  listCompanyAdditionalFieldsController
);
router.post(
  "/:id/additional-fields",
  requirePermission("company_additional_data.manage"),
  validateParams(companyIdParamSchema),
  validateBody(additionalFieldInputSchema),
  addCompanyAdditionalFieldController
);
router.put(
  "/:id/additional-fields/:fieldId",
  requirePermission("company_additional_data.manage"),
  validateParams(additionalFieldParamsSchema),
  validateBody(updateAdditionalFieldSchema),
  updateCompanyAdditionalFieldController
);
router.get(
  "/:id/additional-fields/:fieldId/reveal",
  requirePermission("companies.view"),
  validateParams(additionalFieldParamsSchema),
  revealCompanyAdditionalFieldController
);
router.delete(
  "/:id/additional-fields/:fieldId",
  requirePermission("company_additional_data.manage"),
  validateParams(additionalFieldParamsSchema),
  deleteCompanyAdditionalFieldController
);

// Company Employees
router.get(
  "/:id/employees",
  requirePermission("employees.view"),
  validateParams(companyIdParamSchema),
  validateQuery(listEmployeesQuerySchema),
  listCompanyEmployeesController
);
router.post(
  "/:id/employees",
  requirePermission("employees.create"),
  validateParams(companyIdParamSchema),
  validateBody(createEmployeeSchema),
  createCompanyEmployeeController
);

export default router;
