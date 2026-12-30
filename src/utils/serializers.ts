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
    companyOwnerId: doc.companyOwnerId ?? null,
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

export function serializeCompanyOwner(
  owner: CompanyOwner & { documents?: DbDocument[] }
) {
  const docs = owner.documents ?? [];
  const emiratesIdCopyDoc =
    docs.find((d) => d.category === "EMIRATES_ID_COPY" && !d.isDeleted) ??
    null;
  const passportCopyDoc =
    docs.find((d) => d.category === "PASSPORT_COPY" && !d.isDeleted) ?? null;

  return {
    id: owner.id,
    companyId: owner.companyId,
    name: owner.name,
    phone: owner.phone ?? "",
    email: owner.email ?? "",
    emiratesId: owner.emiratesId ?? "",
    emiratesIdCopy: emiratesIdCopyDoc
      ? serializeDocument(emiratesIdCopyDoc)
      : null,
    passportCopy: passportCopyDoc ? serializeDocument(passportCopyDoc) : null,
    created_date: owner.createdDate.toISOString(),
    updated_date: owner.updatedDate.toISOString(),
    created_by: owner.createdBy,
    latest_updated_by: owner.latestUpdatedBy,
  };
}

export function serializeCompanyAdditionalField(field: CompanyAdditionalField) {
  const hasPassword = Boolean(field.passwordEncrypted);
  return {
    id: field.id,
    companyId: field.companyId,
    title: field.title,
    username: field.username,
    hasPassword,
    maskedPassword: hasPassword ? "••••••••" : "",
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
    eChannelIssueDate: formatDateOnly(company.eChannelIssueDate),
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
  employee: Employee & {
    company?: { id: string; name: string } | null;
    documents?: Array<{
      category: string;
      issueDate: Date | null;
      expiryDate: Date | null;
    }>;
  }
) {
  const emiratesIdDoc = employee.documents?.find(
    (d) => d.category === "EMIRATES_ID"
  );
  const labourCardDoc = employee.documents?.find(
    (d) => d.category === "LABOUR_CARD"
  );
  const emiratesIdExpiryDate = formatDateOnly(
    emiratesIdDoc?.expiryDate ?? null
  );
  const labourCardExpiryDate = formatDateOnly(
    labourCardDoc?.expiryDate ?? null
  );
  const labourCardIssueDate = formatDateOnly(
    labourCardDoc?.issueDate ?? null
  );
  const labourCardDate = labourCardExpiryDate ?? labourCardIssueDate ?? null;

  return {
    id: employee.id,
    companyId: employee.companyId,
    companyName: employee.company?.name ?? undefined,
    name: employee.name,
    email: employee.email ?? "",
    phone: employee.phone ?? "",
    issueDate: formatDateOnly(employee.issueDate),
    expiryDate: formatDateOnly(employee.expiryDate),
    emiratesIdExpiryDate,
    labourCardDate,
    labourCardIssueDate,
    labourCardExpiryDate,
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
    companyId: work.companyId ?? null,
    customCompanyName: work.customCompanyName ?? null,
    companyName: work.company?.name ?? work.customCompanyName ?? "",
    title: work.title ?? null,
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

const WORK_STATUS_LABELS: Record<string, string> = {
  under_process: "Under Process",
  returned_to_modify: "Returned to Modify",
  rejected: "Rejected",
  approved: "Approved",
};

export function deriveWorkHistoryDescription(history: {
  action: string;
  actionDescription?: string | null;
  oldValues?: unknown;
  newValues?: unknown;
}): string {
  if (history.actionDescription?.trim()) {
    return history.actionDescription.trim();
  }
  const oldObj =
    history.oldValues && typeof history.oldValues === "object"
      ? (history.oldValues as Record<string, unknown>)
      : null;
  const newObj =
    history.newValues && typeof history.newValues === "object"
      ? (history.newValues as Record<string, unknown>)
      : null;

  switch (history.action) {
    case "CREATED":
      return "Created work.";
    case "TITLE_UPDATED":
      return "Updated work title.";
    case "DESCRIPTION_UPDATED":
      return "Updated work description.";
    case "COMPANY_CHANGED":
      return "Changed assigned company.";
    case "DATE_CHANGED":
      return "Changed to-do date.";
    case "COMPLETED":
      return "Marked this work as completed.";
    case "STATUS_CHANGED": {
      const fromRaw = typeof oldObj?.status === "string" ? oldObj.status : "";
      const toRaw = typeof newObj?.status === "string" ? newObj.status : "";
      const fromLabel = WORK_STATUS_LABELS[fromRaw] ?? fromRaw;
      const toLabel = WORK_STATUS_LABELS[toRaw] ?? toRaw;
      if (fromLabel && toLabel) {
        return `Changed status from ${fromLabel} to ${toLabel}.`;
      }
      return "Updated work status.";
    }
    case "DELETED":
      return "Archived this work.";
    case "MIGRATED":
      return "Migrated work from browser storage.";
    default:
      return "Updated work details.";
  }
}

export function serializeWorkHistory(history: WorkHistory) {
  return {
    id: history.id,
    workId: history.workId,
    action: history.action,
    actionDescription: deriveWorkHistoryDescription(history),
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
