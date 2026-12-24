import {
  Admin,
  AdminPermission,
  Company,
  CompanyAdditionalField,
  CompanyOwner,
  Document as DbDocument,
  Employee,
  Notification,
  Work,
  WorkHistory,
} from "@prisma/client";
import { formatDateOnly } from "./date";
import { ALL_PERMISSIONS, Permission } from "../types/permissions";

export function serializeAdmin(
  admin: Admin & { permissions?: AdminPermission[] }
) {
  const permissions: Permission[] =
    admin.role === "SUPER_ADMIN"
      ? [...ALL_PERMISSIONS]
      : (admin.permissions ?? []).map((p) => p.permission as Permission);

  return {
    id: admin.id,
    name: admin.name,
    email: admin.email,
    role: admin.role,
    isActive: admin.isActive,
    permissions,
    created_date: admin.createdDate.toISOString(),
    updated_date: admin.updatedDate.toISOString(),
    created_by: admin.createdBy,
    latest_updated_by: admin.latestUpdatedBy,
  };
}

export function serializeDocument(doc: DbDocument) {
  return {
    id: doc.id,
    entityType: doc.entityType,
    companyId: doc.companyId,
    employeeId: doc.employeeId,
    category: doc.category,
    resourceType: doc.resourceType,
    originalFilename: doc.originalFilename,
    mimeType: doc.mimeType,
    fileSize: doc.fileSize,
    issueDate: formatDateOnly(doc.issueDate),
    expiryDate: formatDateOnly(doc.expiryDate),
    created_date: doc.createdDate.toISOString(),
    updated_date: doc.updatedDate.toISOString(),
    created_by: doc.createdBy,
    latest_updated_by: doc.latestUpdatedBy,
  };
}

export function serializeCompanyOwner(owner: CompanyOwner) {
  return {
    id: owner.id,
    companyId: owner.companyId,
    name: owner.name,
    phone: owner.phone ?? "",
    email: owner.email ?? "",
    emiratesId: owner.emiratesId ?? "",
    created_date: owner.createdDate.toISOString(),
    updated_date: owner.updatedDate.toISOString(),
    created_by: owner.createdBy,
    latest_updated_by: owner.latestUpdatedBy,
  };
}

export function serializeCompanyAdditionalField(field: CompanyAdditionalField) {
  return {
    id: field.id,
    companyId: field.companyId,
    fieldName: field.fieldName,
    fieldValue: field.fieldValue,
    created_date: field.createdDate.toISOString(),
    updated_date: field.updatedDate.toISOString(),
    created_by: field.createdBy,
    latest_updated_by: field.latestUpdatedBy,
  };
}

export function serializeCompany(company: Company) {
  return {
    id: company.id,
    name: company.name,
    email: company.email ?? "",
    phone: company.phone ?? "",
    alternativePhone: company.alternativePhone ?? "",
    issueDate: formatDateOnly(company.issueDate),
    expiryDate: formatDateOnly(company.expiryDate),
    tradeLicenceDate: formatDateOnly(company.tradeLicenceDate),
    eChannelDate: formatDateOnly(company.eChannelDate),
    establishmentCardDate: formatDateOnly(company.establishmentCardDate),
    tenancyDate: formatDateOnly(company.tenancyDate),
    created_date: company.createdDate.toISOString(),
    updated_date: company.updatedDate.toISOString(),
    created_by: company.createdBy,
    latest_updated_by: company.latestUpdatedBy,
  };
}

export function serializeEmployee(
  employee: Employee & { company?: { id: string; name: string } | null }
) {
  return {
    id: employee.id,
    companyId: employee.companyId,
    companyName: employee.company?.name ?? undefined,
    name: employee.name,
    email: employee.email ?? "",
    phone: employee.phone ?? "",
    issueDate: formatDateOnly(employee.issueDate),
    expiryDate: formatDateOnly(employee.expiryDate),
    labourCardNumber: employee.labourCardNumber ?? "",
    emiratesIdNumber: employee.emiratesIdNumber ?? "",
    created_date: employee.createdDate.toISOString(),
    updated_date: employee.updatedDate.toISOString(),
    created_by: employee.createdBy,
    latest_updated_by: employee.latestUpdatedBy,
  };
}

export function serializeWork(
  work: Work & { company?: { id: string; name: string } | null }
) {
  return {
    id: work.id,
    legacyClientId: work.legacyClientId ?? null,
    companyId: work.companyId,
    companyName: work.company?.name ?? "",
    description: work.description,
    todoDate: formatDateOnly(work.todoDate)!,
    completionStatus: work.completionStatus,
    status: work.status,
    completedAt: work.completedAt ? work.completedAt.toISOString() : null,
    completed_by: work.completedBy ?? null,
    created_date: work.createdDate.toISOString(),
    updated_date: work.updatedDate.toISOString(),
    created_by: work.createdBy,
    latest_updated_by: work.latestUpdatedBy,
  };
}

export function serializeWorkHistory(history: WorkHistory) {
  return {
    id: history.id,
    workId: history.workId,
    action: history.action,
    oldValues: history.oldValues,
    newValues: history.newValues,
    performedByAdminId: history.performedByAdminId,
    performedByEmail: history.performedByEmail,
    created_date: history.createdDate.toISOString(),
    updated_date: history.updatedDate.toISOString(),
    created_by: history.createdBy,
    latest_updated_by: history.latestUpdatedBy,
  };
}

export function serializeNotification(
  n: Notification & {
    company?: { id: string; name: string } | null;
    employee?: { id: string; name: string; companyId: string } | null;
  }
) {
  return {
    id: n.id,
    entityType: n.entityType,
    companyId: n.companyId,
    companyName: n.company?.name ?? null,
    employeeId: n.employeeId,
    employeeName: n.employee?.name ?? null,
    documentId: n.documentId,
    documentCategory: n.documentCategory,
    documentLabel: n.documentLabel,
    milestone: n.milestone,
    severity: n.severity,
    title: n.title,
    message: n.message,
    expiryDate: formatDateOnly(n.expiryDate),
    daysRemaining: n.daysRemaining,
    isRead: n.isRead,
    readAt: n.readAt ? n.readAt.toISOString() : null,
    readBy: n.readBy ?? null,
    status: n.status,
    created_date: n.createdDate.toISOString(),
    updated_date: n.updatedDate.toISOString(),
    created_by: n.createdBy,
    latest_updated_by: n.latestUpdatedBy,
  };
}
