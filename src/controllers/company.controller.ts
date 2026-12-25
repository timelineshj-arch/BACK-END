import { NextFunction, Request, Response } from "express";
import {
  addCompanyAdditionalField,
  addCompanyOwner,
  createCompany,
  deleteCompanyAdditionalField,
  deleteCompanyOwner,
  getCompanyDetails,
  listCompanies,
  listCompanyAdditionalFields,
  listCompanyDropdownOptions,
  listCompanyOwners,
  revealCompanyAdditionalFieldPassword,
  softDeleteCompany,
  updateCompany,
  updateCompanyAdditionalField,
  updateCompanyEChannelDates,
  updateCompanyOwner,
} from "../services/company.service";
import { createEmployee, listEmployees } from "../services/employee.service";
import { sendSuccess } from "../utils/response";

export async function listCompanyDropdownController(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const items = await listCompanyDropdownOptions();
    sendSuccess(res, items);
  } catch (err) {
    next(err);
  }
}

export async function listCompaniesController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const query = req.query as unknown as Parameters<typeof listCompanies>[0];
    const result = await listCompanies(query);
    sendSuccess(res, result.items, 200, undefined, result.meta);
  } catch (err) {
    next(err);
  }
}

export async function getCompanyController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const data = await getCompanyDetails(String(req.params.id));
    sendSuccess(res, data);
  } catch (err) {
    next(err);
  }
}

export async function createCompanyController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const created = await createCompany(req.admin!, req.body, req.ip);
    sendSuccess(res, created, 201, "Company created successfully");
  } catch (err) {
    next(err);
  }
}

export async function updateCompanyController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const updated = await updateCompany(
      req.admin!,
      String(req.params.id),
      req.body,
      req.ip
    );
    sendSuccess(res, updated, 200, "Company updated successfully");
  } catch (err) {
    next(err);
  }
}

export async function updateCompanyEChannelDatesController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const updated = await updateCompanyEChannelDates(
      req.admin!,
      String(req.params.id),
      req.body,
      req.ip
    );
    sendSuccess(res, updated, 200, "E-Channel dates updated successfully");
  } catch (err) {
    next(err);
  }
}

export async function deleteCompanyController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    await softDeleteCompany(req.admin!, String(req.params.id), req.ip);
    sendSuccess(res, null, 200, "Company archived successfully");
  } catch (err) {
    next(err);
  }
}

// Owners
export async function listCompanyOwnersController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const owners = await listCompanyOwners(String(req.params.id));
    sendSuccess(res, owners);
  } catch (err) {
    next(err);
  }
}

export async function addCompanyOwnerController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const owner = await addCompanyOwner(
      req.admin!,
      String(req.params.id),
      req.body,
      req.ip
    );
    sendSuccess(res, owner, 201, "Company owner added successfully");
  } catch (err) {
    next(err);
  }
}

export async function updateCompanyOwnerController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const owner = await updateCompanyOwner(
      req.admin!,
      String(req.params.id),
      String(req.params.ownerId),
      req.body,
      req.ip
    );
    sendSuccess(res, owner, 200, "Company owner updated successfully");
  } catch (err) {
    next(err);
  }
}

export async function deleteCompanyOwnerController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    await deleteCompanyOwner(
      req.admin!,
      String(req.params.id),
      String(req.params.ownerId),
      req.ip
    );
    sendSuccess(res, null, 200, "Company owner deleted successfully");
  } catch (err) {
    next(err);
  }
}

// Additional Fields
export async function listCompanyAdditionalFieldsController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const fields = await listCompanyAdditionalFields(String(req.params.id));
    sendSuccess(res, fields);
  } catch (err) {
    next(err);
  }
}

export async function addCompanyAdditionalFieldController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const field = await addCompanyAdditionalField(
      req.admin!,
      String(req.params.id),
      req.body,
      req.ip
    );
    sendSuccess(res, field, 201, "Additional field added successfully");
  } catch (err) {
    next(err);
  }
}

export async function updateCompanyAdditionalFieldController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const field = await updateCompanyAdditionalField(
      req.admin!,
      String(req.params.id),
      String(req.params.fieldId),
      req.body,
      req.ip
    );
    sendSuccess(res, field, 200, "Additional field updated successfully");
  } catch (err) {
    next(err);
  }
}

export async function revealCompanyAdditionalFieldController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await revealCompanyAdditionalFieldPassword(
      req.admin!,
      String(req.params.id),
      String(req.params.fieldId),
      req.ip
    );
    sendSuccess(res, result);
  } catch (err) {
    next(err);
  }
}

export async function deleteCompanyAdditionalFieldController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    await deleteCompanyAdditionalField(
      req.admin!,
      String(req.params.id),
      String(req.params.fieldId),
      req.ip
    );
    sendSuccess(res, null, 200, "Additional field deleted successfully");
  } catch (err) {
    next(err);
  }
}

// Company Employees
export async function listCompanyEmployeesController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const query = req.query as unknown as Omit<
      Parameters<typeof listEmployees>[0],
      "companyId"
    >;
    const result = await listEmployees({
      ...query,
      companyId: String(req.params.id),
    });
    sendSuccess(res, result.items, 200, undefined, result.meta);
  } catch (err) {
    next(err);
  }
}

export async function createCompanyEmployeeController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const created = await createEmployee(
      req.admin!,
      String(req.params.id),
      req.body,
      req.ip
    );
    sendSuccess(res, created, 201, "Employee created successfully");
  } catch (err) {
    next(err);
  }
}
