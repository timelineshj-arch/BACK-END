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
  serializeCompany,
  serializeCompanyAdditionalField,
  serializeCompanyOwner,
  serializeDocument,
  serializeNotification,
} from "../utils/serializers";
import { scheduleBackgroundExpirySync } from "./expiry.service";

export const REQUIRED_COMPANY_DOCUMENT_CATEGORIES: DocumentCategory[] = [
  "TRADE_LICENCE",
  "E_CHANNEL",
  "ESTABLISHMENT_CARD",
  "TENANCY",
];

type ExpiryIndicator = "VALID" | "UPCOMING" | "EXPIRED" | "NO_DATE";

function computeCompanyExpiryIndicator(dates: Array<Date | null>): ExpiryIndicator {
  const validDates = dates.filter((d): d is Date => d !== null);
  if (validDates.length === 0) return "NO_DATE";

  let hasUpcoming = false;
  for (const dt of validDates) {
    const days = getDaysRemainingInTimezone(dt);
    if (days < 0) return "EXPIRED";
    if (days <= 30) hasUpcoming = true;
  }
  return hasUpcoming ? "UPCOMING" : "VALID";
}

export async function listCompanyDropdownOptions() {
  return prisma.company.findMany({
    where: { isDeleted: false },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}

export async function listCompanies(params: {
  search?: string;
  companyName?: string;
  expiryStatus?: "all" | "valid" | "upcoming" | "expired";
  issueDate?: string;
  expiryDate?: string;
  upcomingExpiry?: string;
  expiredDocuments?: string;
  sortBy: "name" | "expiryDate" | "tradeLicenceDate" | "createdDate";
  sortOrder: "asc" | "desc";
  page: number;
  limit: number;
}) {
  const where: Prisma.CompanyWhereInput = { isDeleted: false };
  const andConditions: Prisma.CompanyWhereInput[] = [];

  if (params.search?.trim()) {
    const q = params.search.trim();
    andConditions.push({
      OR: [
        { name: { contains: q, mode: "insensitive" } },
        { email: { contains: q, mode: "insensitive" } },
        { phone: { contains: q, mode: "insensitive" } },
        { alternativePhone: { contains: q, mode: "insensitive" } },
      ],
    });
  }

  if (params.companyName?.trim()) {
    andConditions.push({
      name: { contains: params.companyName.trim(), mode: "insensitive" },
    });
  }

  if (params.issueDate?.trim()) {
    const dt = parseOptionalDateOnly(params.issueDate);
    if (dt) andConditions.push({ issueDate: dt });
  }

  if (params.expiryDate?.trim()) {
    const dt = parseOptionalDateOnly(params.expiryDate);
    if (dt) andConditions.push({ expiryDate: dt });
  }

  if (andConditions.length > 0) {
    where.AND = andConditions;
  }

  const hasComputedExpiryFilter =
    (params.expiryStatus && params.expiryStatus !== "all") ||
    params.upcomingExpiry === "true" ||
    params.expiredDocuments === "true";

  const orderBy: Prisma.CompanyOrderByWithRelationInput = {
    [params.sortBy]: params.sortOrder,
  };

  if (!hasComputedExpiryFilter) {
    const skip = (params.page - 1) * params.limit;
    const [total, pagedCompanies] = await Promise.all([
      prisma.company.count({ where }),
      prisma.company.findMany({
        where,
        include: {
          _count: {
            select: {
              owners: { where: { isDeleted: false } },
              employees: { where: { isDeleted: false } },
            },
          },
          documents: {
            where: { isDeleted: false, expiryDate: { not: null } },
            select: { expiryDate: true },
          },
        },
        orderBy,
        skip,
        take: params.limit,
      }),
    ]);

    const items = pagedCompanies.map((company) => {
      const allDates = [
        company.expiryDate,
        company.tradeLicenceDate,
        company.eChannelDate,
        company.establishmentCardDate,
        company.tenancyDate,
        ...company.documents.map((d) => d.expiryDate),
      ];
      const indicator = computeCompanyExpiryIndicator(allDates);
      const hasExpiredDocs = allDates.some(
        (d) => d !== null && getDaysRemainingInTimezone(d) < 0
      );
      const hasUpcomingDocs = allDates.some((d) => {
        if (!d) return false;
        const days = getDaysRemainingInTimezone(d);
        return days >= 0 && days <= 30;
      });

      return {
        ...serializeCompany(company),
        ownerCount: company._count.owners,
        employeeCount: company._count.employees,
        expiryIndicator: indicator,
        hasExpiredDocs,
        hasUpcomingDocs,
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

  const companies = await prisma.company.findMany({
    where,
    include: {
      _count: {
        select: {
          owners: { where: { isDeleted: false } },
          employees: { where: { isDeleted: false } },
        },
      },
      documents: {
        where: { isDeleted: false },
        select: { expiryDate: true },
      },
    },
    orderBy,
  });

  const enriched = companies.map((company) => {
    const allDates = [
      company.expiryDate,
      company.tradeLicenceDate,
      company.eChannelDate,
      company.establishmentCardDate,
      company.tenancyDate,
      ...company.documents.map((d) => d.expiryDate),
    ];
    const indicator = computeCompanyExpiryIndicator(allDates);
    const hasExpiredDocs = allDates.some(
      (d) => d !== null && getDaysRemainingInTimezone(d) < 0
    );
    const hasUpcomingDocs = allDates.some((d) => {
      if (!d) return false;
      const days = getDaysRemainingInTimezone(d);
      return days >= 0 && days <= 30;
    });

    return {
      ...serializeCompany(company),
      ownerCount: company._count.owners,
      employeeCount: company._count.employees,
      expiryIndicator: indicator,
      hasExpiredDocs,
      hasUpcomingDocs,
    };
  });

  const filtered = enriched.filter((c) => {
    if (params.expiryStatus === "valid" && c.expiryIndicator !== "VALID") {
      return false;
    }
    if (
      params.expiryStatus === "upcoming" &&
      c.expiryIndicator !== "UPCOMING"
    ) {
      return false;
    }
    if (params.expiryStatus === "expired" && c.expiryIndicator !== "EXPIRED") {
      return false;
    }
    if (params.upcomingExpiry === "true" && !c.hasUpcomingDocs) {
      return false;
    }
    if (params.expiredDocuments === "true" && !c.hasExpiredDocs) {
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

export async function getCompanyDetails(companyId: string) {
  const company = await prisma.company.findFirst({
    where: { id: companyId, isDeleted: false },
    include: {
      owners: {
        where: { isDeleted: false },
        orderBy: { createdDate: "asc" },
      },
      additionalFields: {
        orderBy: { createdDate: "asc" },
      },
      documents: {
        where: { isDeleted: false, entityType: "COMPANY" },
        orderBy: { createdDate: "desc" },
      },
      employees: {
        where: { isDeleted: false },
        select: { id: true, expiryDate: true },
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

  if (!company) {
    throw new NotFoundError("Company not found");
  }

  const companyDocDates = [
    company.expiryDate,
    company.tradeLicenceDate,
    company.eChannelDate,
    company.establishmentCardDate,
    company.tenancyDate,
    ...company.documents.map((d) => d.expiryDate),
  ];

  const expiredDocuments = companyDocDates.filter(
    (d) => d !== null && getDaysRemainingInTimezone(d) < 0
  ).length;

  const upcomingExpiries = companyDocDates.filter((d) => {
    if (!d) return false;
    const days = getDaysRemainingInTimezone(d);
    return days >= 0 && days <= 30;
  }).length;

  const serializedDocs = company.documents.map(serializeDocument);
  const categoryStatus = REQUIRED_COMPANY_DOCUMENT_CATEGORIES.map((category) => {
    const doc = serializedDocs.find((d) => d.category === category) ?? null;
    return {
      category,
      uploaded: Boolean(doc),
      document: doc,
    };
  });

  return {
    company: serializeCompany(company),
    owners: company.owners.map(serializeCompanyOwner),
    additionalFields: company.additionalFields.map(
      serializeCompanyAdditionalField
    ),
    documents: serializedDocs,
    categoryStatus,
    notifications: company.notifications.map(serializeNotification),
    summary: {
      totalEmployees: company.employees.length,
      activeAlerts: company.notifications.length,
      expiredDocuments,
      upcomingExpiries,
    },
  };
}

export async function createCompany(
  actor: { id: string; email: string },
  data: {
    name: string;
    email?: string;
    phone?: string;
    alternativePhone?: string;
    issueDate?: string | null;
    expiryDate?: string | null;
    tradeLicenceDate?: string | null;
    eChannelDate?: string | null;
    establishmentCardDate?: string | null;
    tenancyDate?: string | null;
    owners?: Array<{
      name: string;
      phone?: string;
      email?: string;
      emiratesId?: string;
    }>;
    additionalFields?: Array<{ fieldName: string; fieldValue: string }>;
  },
  ipAddress?: string
) {
  const company = await prisma.$transaction(async (tx) => {
    const created = await tx.company.create({
      data: {
        name: data.name.trim(),
        email: data.email?.trim() || null,
        phone: data.phone?.trim() || null,
        alternativePhone: data.alternativePhone?.trim() || null,
        issueDate: parseOptionalDateOnly(data.issueDate),
        expiryDate: parseOptionalDateOnly(data.expiryDate),
        tradeLicenceDate: parseOptionalDateOnly(data.tradeLicenceDate),
        eChannelDate: parseOptionalDateOnly(data.eChannelDate),
        establishmentCardDate: parseOptionalDateOnly(
          data.establishmentCardDate
        ),
        tenancyDate: parseOptionalDateOnly(data.tenancyDate),
        createdBy: actor.email,
        latestUpdatedBy: actor.email,
        owners: data.owners?.length
          ? {
              create: data.owners.map((owner) => ({
                name: owner.name.trim(),
                phone: owner.phone?.trim() || null,
                email: owner.email?.trim() || null,
                emiratesId: owner.emiratesId?.trim() || null,
                createdBy: actor.email,
                latestUpdatedBy: actor.email,
              })),
            }
          : undefined,
        additionalFields: data.additionalFields?.length
          ? {
              create: data.additionalFields.map((field) => ({
                fieldName: field.fieldName.trim(),
                fieldValue: field.fieldValue.trim(),
                createdBy: actor.email,
                latestUpdatedBy: actor.email,
              })),
            }
          : undefined,
      },
    });

    await recordAuditLog(
      {
        adminId: actor.id,
        adminEmail: actor.email,
        action: "COMPANY_CREATED",
        entityType: "Company",
        entityId: created.id,
        newValues: {
          name: created.name,
          email: created.email,
          phone: created.phone,
        },
        ipAddress,
      },
      tx
    );

    return created;
  });

  scheduleBackgroundExpirySync(actor.email, { companyId: company.id });

  return serializeCompany(company);
}

export async function updateCompany(
  actor: { id: string; email: string },
  companyId: string,
  data: {
    name: string;
    email?: string;
    phone?: string;
    alternativePhone?: string;
    issueDate?: string | null;
    expiryDate?: string | null;
    tradeLicenceDate?: string | null;
    eChannelDate?: string | null;
    establishmentCardDate?: string | null;
    tenancyDate?: string | null;
  },
  ipAddress?: string
) {
  const existing = await prisma.company.findFirst({
    where: { id: companyId, isDeleted: false },
  });
  if (!existing) {
    throw new NotFoundError("Company not found");
  }

  const updated = await prisma.$transaction(async (tx) => {
    const company = await tx.company.update({
      where: { id: companyId },
      data: {
        name: data.name.trim(),
        email: data.email?.trim() || null,
        phone: data.phone?.trim() || null,
        alternativePhone: data.alternativePhone?.trim() || null,
        issueDate: parseOptionalDateOnly(data.issueDate),
        expiryDate: parseOptionalDateOnly(data.expiryDate),
        tradeLicenceDate: parseOptionalDateOnly(data.tradeLicenceDate),
        eChannelDate: parseOptionalDateOnly(data.eChannelDate),
        establishmentCardDate: parseOptionalDateOnly(
          data.establishmentCardDate
        ),
        tenancyDate: parseOptionalDateOnly(data.tenancyDate),
        latestUpdatedBy: actor.email,
      },
    });

    await recordAuditLog(
      {
        adminId: actor.id,
        adminEmail: actor.email,
        action: "COMPANY_UPDATED",
        entityType: "Company",
        entityId: companyId,
        oldValues: {
          name: existing.name,
          expiryDate: formatDateOnly(existing.expiryDate),
          tradeLicenceDate: formatDateOnly(existing.tradeLicenceDate),
        },
        newValues: {
          name: company.name,
          expiryDate: formatDateOnly(company.expiryDate),
          tradeLicenceDate: formatDateOnly(company.tradeLicenceDate),
        },
        ipAddress,
      },
      tx
    );

    return company;
  });

  scheduleBackgroundExpirySync(actor.email, { companyId });

  return serializeCompany(updated);
}

export async function softDeleteCompany(
  actor: { id: string; email: string },
  companyId: string,
  ipAddress?: string
): Promise<void> {
  const existing = await prisma.company.findFirst({
    where: { id: companyId, isDeleted: false },
  });
  if (!existing) {
    throw new NotFoundError("Company not found");
  }

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.company.update({
      where: { id: companyId },
      data: {
        isDeleted: true,
        deletedAt: now,
        deletedBy: actor.email,
        latestUpdatedBy: actor.email,
      },
    });

    await tx.notification.updateMany({
      where: { companyId, status: "ACTIVE" },
      data: { status: "OBSOLETE", latestUpdatedBy: actor.email },
    });

    await recordAuditLog(
      {
        adminId: actor.id,
        adminEmail: actor.email,
        action: "COMPANY_ARCHIVED",
        entityType: "Company",
        entityId: companyId,
        oldValues: { name: existing.name, isDeleted: false },
        newValues: { isDeleted: true },
        ipAddress,
      },
      tx
    );
  });
}

// --- Owners ---
export async function listCompanyOwners(companyId: string) {
  const company = await prisma.company.findFirst({
    where: { id: companyId, isDeleted: false },
    select: { id: true },
  });
  if (!company) throw new NotFoundError("Company not found");

  const owners = await prisma.companyOwner.findMany({
    where: { companyId, isDeleted: false },
    orderBy: { createdDate: "asc" },
  });
  return owners.map(serializeCompanyOwner);
}

export async function addCompanyOwner(
  actor: { id: string; email: string },
  companyId: string,
  data: { name: string; phone?: string; email?: string; emiratesId?: string },
  ipAddress?: string
) {
  const company = await prisma.company.findFirst({
    where: { id: companyId, isDeleted: false },
    select: { id: true },
  });
  if (!company) throw new NotFoundError("Company not found");

  const owner = await prisma.$transaction(async (tx) => {
    const created = await tx.companyOwner.create({
      data: {
        companyId,
        name: data.name.trim(),
        phone: data.phone?.trim() || null,
        email: data.email?.trim() || null,
        emiratesId: data.emiratesId?.trim() || null,
        createdBy: actor.email,
        latestUpdatedBy: actor.email,
      },
    });

    await recordAuditLog(
      {
        adminId: actor.id,
        adminEmail: actor.email,
        action: "COMPANY_OWNER_ADDED",
        entityType: "CompanyOwner",
        entityId: created.id,
        newValues: { companyId, name: created.name },
        ipAddress,
      },
      tx
    );
    return created;
  });

  return serializeCompanyOwner(owner);
}

export async function updateCompanyOwner(
  actor: { id: string; email: string },
  companyId: string,
  ownerId: string,
  data: { name: string; phone?: string; email?: string; emiratesId?: string },
  ipAddress?: string
) {
  const existing = await prisma.companyOwner.findFirst({
    where: { id: ownerId, companyId, isDeleted: false },
  });
  if (!existing) throw new NotFoundError("Company owner not found");

  const updated = await prisma.$transaction(async (tx) => {
    const owner = await tx.companyOwner.update({
      where: { id: ownerId },
      data: {
        name: data.name.trim(),
        phone: data.phone?.trim() || null,
        email: data.email?.trim() || null,
        emiratesId: data.emiratesId?.trim() || null,
        latestUpdatedBy: actor.email,
      },
    });

    await recordAuditLog(
      {
        adminId: actor.id,
        adminEmail: actor.email,
        action: "COMPANY_OWNER_UPDATED",
        entityType: "CompanyOwner",
        entityId: ownerId,
        oldValues: { name: existing.name },
        newValues: { name: owner.name },
        ipAddress,
      },
      tx
    );
    return owner;
  });

  return serializeCompanyOwner(updated);
}

export async function deleteCompanyOwner(
  actor: { id: string; email: string },
  companyId: string,
  ownerId: string,
  ipAddress?: string
): Promise<void> {
  const existing = await prisma.companyOwner.findFirst({
    where: { id: ownerId, companyId, isDeleted: false },
  });
  if (!existing) throw new NotFoundError("Company owner not found");

  await prisma.$transaction(async (tx) => {
    await tx.companyOwner.update({
      where: { id: ownerId },
      data: { isDeleted: true, latestUpdatedBy: actor.email },
    });

    await recordAuditLog(
      {
        adminId: actor.id,
        adminEmail: actor.email,
        action: "COMPANY_OWNER_DELETED",
        entityType: "CompanyOwner",
        entityId: ownerId,
        oldValues: { companyId, name: existing.name },
        ipAddress,
      },
      tx
    );
  });
}

// --- Additional Fields ---
export async function listCompanyAdditionalFields(companyId: string) {
  const company = await prisma.company.findFirst({
    where: { id: companyId, isDeleted: false },
    select: { id: true },
  });
  if (!company) throw new NotFoundError("Company not found");

  const fields = await prisma.companyAdditionalField.findMany({
    where: { companyId },
    orderBy: { createdDate: "asc" },
  });
  return fields.map(serializeCompanyAdditionalField);
}

export async function addCompanyAdditionalField(
  actor: { id: string; email: string },
  companyId: string,
  data: { fieldName: string; fieldValue: string },
  ipAddress?: string
) {
  const company = await prisma.company.findFirst({
    where: { id: companyId, isDeleted: false },
    select: { id: true },
  });
  if (!company) throw new NotFoundError("Company not found");

  const field = await prisma.$transaction(async (tx) => {
    const created = await tx.companyAdditionalField.create({
      data: {
        companyId,
        fieldName: data.fieldName.trim(),
        fieldValue: data.fieldValue.trim(),
        createdBy: actor.email,
        latestUpdatedBy: actor.email,
      },
    });

    await recordAuditLog(
      {
        adminId: actor.id,
        adminEmail: actor.email,
        action: "COMPANY_FIELD_ADDED",
        entityType: "CompanyAdditionalField",
        entityId: created.id,
        newValues: {
          companyId,
          fieldName: created.fieldName,
          fieldValue: created.fieldValue,
        },
        ipAddress,
      },
      tx
    );

    return created;
  });

  return serializeCompanyAdditionalField(field);
}

export async function updateCompanyAdditionalField(
  actor: { id: string; email: string },
  companyId: string,
  fieldId: string,
  data: { fieldName: string; fieldValue: string },
  ipAddress?: string
) {
  const existing = await prisma.companyAdditionalField.findFirst({
    where: { id: fieldId, companyId },
  });
  if (!existing) throw new NotFoundError("Additional field not found");

  const updated = await prisma.$transaction(async (tx) => {
    const field = await tx.companyAdditionalField.update({
      where: { id: fieldId },
      data: {
        fieldName: data.fieldName.trim(),
        fieldValue: data.fieldValue.trim(),
        latestUpdatedBy: actor.email,
      },
    });

    await recordAuditLog(
      {
        adminId: actor.id,
        adminEmail: actor.email,
        action: "COMPANY_FIELD_UPDATED",
        entityType: "CompanyAdditionalField",
        entityId: fieldId,
        oldValues: {
          fieldName: existing.fieldName,
          fieldValue: existing.fieldValue,
        },
        newValues: {
          fieldName: field.fieldName,
          fieldValue: field.fieldValue,
        },
        ipAddress,
      },
      tx
    );

    return field;
  });

  return serializeCompanyAdditionalField(updated);
}

export async function deleteCompanyAdditionalField(
  actor: { id: string; email: string },
  companyId: string,
  fieldId: string,
  ipAddress?: string
): Promise<void> {
  const existing = await prisma.companyAdditionalField.findFirst({
    where: { id: fieldId, companyId },
  });
  if (!existing) throw new NotFoundError("Additional field not found");

  await prisma.$transaction(async (tx) => {
    await tx.companyAdditionalField.delete({ where: { id: fieldId } });

    await recordAuditLog(
      {
        adminId: actor.id,
        adminEmail: actor.email,
        action: "COMPANY_FIELD_DELETED",
        entityType: "CompanyAdditionalField",
        entityId: fieldId,
        oldValues: {
          companyId,
          fieldName: existing.fieldName,
          fieldValue: existing.fieldValue,
        },
        ipAddress,
      },
      tx
    );
  });
}
