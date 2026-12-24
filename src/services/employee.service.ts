import { DocumentCategory, Prisma } from "@prisma/client";
import { prisma } from "../config/prisma";
import { NotFoundError } from "../utils/errors";
import {
  formatDateOnly,
  getDaysRemainingInTimezone,
  parseOptionalDateOnly,
} from "../utils/date";
import { recordAuditLog } from "../utils/audit";
import {
  serializeDocument,
  serializeEmployee,
  serializeNotification,
} from "../utils/serializers";
import { scheduleBackgroundExpirySync } from "./expiry.service";

export const REQUIRED_EMPLOYEE_DOCUMENT_CATEGORIES: DocumentCategory[] = [
  "LABOUR_CARD",
  "EMIRATES_ID",
  "PASSPORT",
  "RESIDENCY",
  "PHOTO",
];

function computeEmployeeExpiryStatus(
  dates: Array<Date | null>
): "VALID" | "UPCOMING" | "EXPIRED" | "NO_DATE" {
  const valid = dates.filter((d): d is Date => d !== null);
  if (valid.length === 0) return "NO_DATE";
  let upcoming = false;
  for (const dt of valid) {
    const days = getDaysRemainingInTimezone(dt);
    if (days < 0) return "EXPIRED";
    if (days <= 30) upcoming = true;
  }
  return upcoming ? "UPCOMING" : "VALID";
}

export async function listEmployees(params: {
  companyId?: string;
  search?: string;
  expiryStatus?: "all" | "valid" | "upcoming" | "expired";
  documentCategory?: DocumentCategory | "";
  sortBy: "name" | "expiryDate" | "createdDate";
  sortOrder: "asc" | "desc";
  page: number;
  limit: number;
}) {
  const where: Prisma.EmployeeWhereInput = {
    isDeleted: false,
    company: { isDeleted: false },
  };

  if (params.companyId) {
    where.companyId = params.companyId;
  }

  if (params.search?.trim()) {
    const q = params.search.trim();
    where.OR = [
      { name: { contains: q, mode: "insensitive" } },
      { email: { contains: q, mode: "insensitive" } },
      { phone: { contains: q, mode: "insensitive" } },
    ];
  }

  const hasComputedFilter =
    (params.expiryStatus && params.expiryStatus !== "all") ||
    Boolean(params.documentCategory);

  if (!hasComputedFilter) {
    const skip = (params.page - 1) * params.limit;
    const [total, pagedEmployees] = await Promise.all([
      prisma.employee.count({ where }),
      prisma.employee.findMany({
        where,
        include: {
          company: { select: { id: true, name: true } },
          documents: {
            where: { isDeleted: false },
            select: { id: true, category: true, expiryDate: true },
          },
        },
        orderBy: { [params.sortBy]: params.sortOrder },
        skip,
        take: params.limit,
      }),
    ]);

    const items = pagedEmployees.map((emp) => {
      const docDates = [
        emp.expiryDate,
        ...emp.documents.map((d) => d.expiryDate),
      ];
      const expiryIndicator = computeEmployeeExpiryStatus(docDates);
      const uploadedCategories = new Set(emp.documents.map((d) => d.category));
      const missingDocumentsCount = REQUIRED_EMPLOYEE_DOCUMENT_CATEGORIES.filter(
        (cat) => !uploadedCategories.has(cat)
      ).length;

      return {
        ...serializeEmployee(emp),
        expiryIndicator,
        documentCount: emp.documents.length,
        missingDocumentsCount,
        uploadedCategories: Array.from(uploadedCategories),
      };
    });

    return {
      items,
      meta: {
        page: params.page,
        limit: params.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / params.limit)),
      },
    };
  }

  const employees = await prisma.employee.findMany({
    where,
    include: {
      company: { select: { id: true, name: true } },
      documents: {
        where: { isDeleted: false },
        select: { id: true, category: true, expiryDate: true },
      },
    },
    orderBy: { [params.sortBy]: params.sortOrder },
  });

  const enriched = employees.map((emp) => {
    const docDates = [
      emp.expiryDate,
      ...emp.documents.map((d) => d.expiryDate),
    ];
    const expiryIndicator = computeEmployeeExpiryStatus(docDates);
    const uploadedCategories = new Set(emp.documents.map((d) => d.category));
    const missingDocumentsCount = REQUIRED_EMPLOYEE_DOCUMENT_CATEGORIES.filter(
      (cat) => !uploadedCategories.has(cat)
    ).length;

    return {
      ...serializeEmployee(emp),
      expiryIndicator,
      documentCount: emp.documents.length,
      missingDocumentsCount,
      uploadedCategories: Array.from(uploadedCategories),
    };
  });

  const filtered = enriched.filter((emp) => {
    if (params.expiryStatus === "valid" && emp.expiryIndicator !== "VALID") {
      return false;
    }
    if (
      params.expiryStatus === "upcoming" &&
      emp.expiryIndicator !== "UPCOMING"
    ) {
      return false;
    }
    if (
      params.expiryStatus === "expired" &&
      emp.expiryIndicator !== "EXPIRED"
    ) {
      return false;
    }
    if (
      params.documentCategory &&
      !emp.uploadedCategories.includes(params.documentCategory)
    ) {
      return false;
    }
    return true;
  });

  const total = filtered.length;
  const start = (params.page - 1) * params.limit;
  const items = filtered.slice(start, start + params.limit);

  return {
    items,
    meta: {
      page: params.page,
      limit: params.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / params.limit)),
    },
  };
}

export async function getEmployeeDetails(employeeId: string) {
  const emp = await prisma.employee.findFirst({
    where: {
      id: employeeId,
      isDeleted: false,
      company: { isDeleted: false },
    },
    include: {
      company: { select: { id: true, name: true } },
      documents: {
        where: { isDeleted: false, entityType: "EMPLOYEE" },
        orderBy: { createdDate: "desc" },
      },
      notifications: {
        where: { status: "ACTIVE" },
        include: {
          company: { select: { id: true, name: true } },
          employee: { select: { id: true, name: true, companyId: true } },
        },
        orderBy: [{ isRead: "asc" }, { createdDate: "desc" }],
      },
    },
  });

  if (!emp) {
    throw new NotFoundError("Employee not found");
  }

  const docs = emp.documents.map(serializeDocument);
  const categoryStatus = REQUIRED_EMPLOYEE_DOCUMENT_CATEGORIES.map(
    (category) => {
      const doc = docs.find((d) => d.category === category) ?? null;
      return {
        category,
        uploaded: Boolean(doc),
        document: doc,
      };
    }
  );

  return {
    employee: serializeEmployee(emp),
    company: emp.company,
    documents: docs,
    categoryStatus,
    notifications: emp.notifications.map(serializeNotification),
  };
}

export async function createEmployee(
  actor: { id: string; email: string },
  companyId: string,
  data: {
    name: string;
    email?: string;
    phone?: string;
    issueDate?: string | null;
    expiryDate?: string | null;
    labourCardNumber?: string;
    emiratesIdNumber?: string;
  },
  ipAddress?: string
) {
  const company = await prisma.company.findFirst({
    where: { id: companyId, isDeleted: false },
    select: { id: true, name: true },
  });
  if (!company) {
    throw new NotFoundError("Company not found");
  }

  const employee = await prisma.$transaction(async (tx) => {
    const created = await tx.employee.create({
      data: {
        companyId,
        name: data.name.trim(),
        email: data.email?.trim() || null,
        phone: data.phone?.trim() || null,
        issueDate: parseOptionalDateOnly(data.issueDate),
        expiryDate: parseOptionalDateOnly(data.expiryDate),
        labourCardNumber: data.labourCardNumber?.trim() || null,
        emiratesIdNumber: data.emiratesIdNumber?.trim() || null,
        createdBy: actor.email,
        latestUpdatedBy: actor.email,
      },
      include: { company: { select: { id: true, name: true } } },
    });

    await recordAuditLog(
      {
        adminId: actor.id,
        adminEmail: actor.email,
        action: "EMPLOYEE_CREATED",
        entityType: "Employee",
        entityId: created.id,
        newValues: { companyId, name: created.name },
        ipAddress,
      },
      tx
    );

    return created;
  });

  if (employee.expiryDate) {
    scheduleBackgroundExpirySync(actor.email, { employeeId: employee.id });
  }

  return serializeEmployee(employee);
}

export async function updateEmployee(
  actor: { id: string; email: string },
  employeeId: string,
  data: {
    companyId?: string;
    name: string;
    email?: string;
    phone?: string;
    issueDate?: string | null;
    expiryDate?: string | null;
    labourCardNumber?: string;
    emiratesIdNumber?: string;
  },
  ipAddress?: string
) {
  const existing = await prisma.employee.findFirst({
    where: {
      id: employeeId,
      isDeleted: false,
      company: { isDeleted: false },
    },
  });
  if (!existing) {
    throw new NotFoundError("Employee not found");
  }

  const targetCompanyId = data.companyId || existing.companyId;
  if (targetCompanyId !== existing.companyId) {
    const company = await prisma.company.findFirst({
      where: { id: targetCompanyId, isDeleted: false },
      select: { id: true },
    });
    if (!company) throw new NotFoundError("Target company not found");
  }

  const updated = await prisma.$transaction(async (tx) => {
    const emp = await tx.employee.update({
      where: { id: employeeId },
      data: {
        companyId: targetCompanyId,
        name: data.name.trim(),
        email: data.email?.trim() || null,
        phone: data.phone?.trim() || null,
        issueDate: parseOptionalDateOnly(data.issueDate),
        expiryDate: parseOptionalDateOnly(data.expiryDate),
        labourCardNumber: data.labourCardNumber?.trim() || null,
        emiratesIdNumber: data.emiratesIdNumber?.trim() || null,
        latestUpdatedBy: actor.email,
      },
      include: { company: { select: { id: true, name: true } } },
    });

    await recordAuditLog(
      {
        adminId: actor.id,
        adminEmail: actor.email,
        action: "EMPLOYEE_UPDATED",
        entityType: "Employee",
        entityId: employeeId,
        oldValues: {
          name: existing.name,
          expiryDate: formatDateOnly(existing.expiryDate),
        },
        newValues: {
          name: emp.name,
          expiryDate: formatDateOnly(emp.expiryDate),
        },
        ipAddress,
      },
      tx
    );

    return emp;
  });

  scheduleBackgroundExpirySync(actor.email, { employeeId });

  return serializeEmployee(updated);
}

export async function softDeleteEmployee(
  actor: { id: string; email: string },
  employeeId: string,
  ipAddress?: string
): Promise<void> {
  const existing = await prisma.employee.findFirst({
    where: { id: employeeId, isDeleted: false },
  });
  if (!existing) {
    throw new NotFoundError("Employee not found");
  }

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.employee.update({
      where: { id: employeeId },
      data: {
        isDeleted: true,
        deletedAt: now,
        deletedBy: actor.email,
        latestUpdatedBy: actor.email,
      },
    });

    await tx.notification.updateMany({
      where: { employeeId, status: "ACTIVE" },
      data: { status: "OBSOLETE", latestUpdatedBy: actor.email },
    });

    await recordAuditLog(
      {
        adminId: actor.id,
        adminEmail: actor.email,
        action: "EMPLOYEE_ARCHIVED",
        entityType: "Employee",
        entityId: employeeId,
        oldValues: { name: existing.name, companyId: existing.companyId },
        newValues: { isDeleted: true },
        ipAddress,
      },
      tx
    );
  });
}
