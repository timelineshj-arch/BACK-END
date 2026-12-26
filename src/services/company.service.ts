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
  decryptCredentialSecret,
  encryptCredentialSecret,
} from "../utils/crypto";
import {
  serializeCompany,
  serializeCompanyAdditionalField,
  serializeCompanyOwner,
  serializeDocument,
  serializeNotification,
} from "../utils/serializers";
import {
  markObsoleteNotificationsForTarget,
  scheduleBackgroundExpirySync,
} from "./expiry.service";

export const REQUIRED_COMPANY_DOCUMENT_CATEGORIES: DocumentCategory[] = [
  "TRADE_LICENCE",
  "E_CHANNEL",
  "ESTABLISHMENT_CARD",
  "TENANCY",
];

export const OWNED_COMPANY_DOCUMENT_CATEGORIES: DocumentCategory[] = [
  "EMIRATES_ID_COPY",
  "PASSPORT_COPY",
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

  const orderColumnMap: Record<
    "name" | "expiryDate" | "tradeLicenceDate" | "createdDate",
    Prisma.Sql
  > = {
    name: Prisma.sql`c.name`,
    expiryDate: Prisma.sql`c.expiry_date`,
    tradeLicenceDate: Prisma.sql`c.trade_licence_date`,
    createdDate: Prisma.sql`c.created_date`,
  };
  const orderCol = orderColumnMap[params.sortBy] ?? Prisma.sql`c.created_date`;
  const orderDir =
    params.sortOrder === "asc" ? Prisma.sql`ASC` : Prisma.sql`DESC`;

  const sqlFilters: Prisma.Sql[] = [Prisma.sql`c.is_deleted = false`];
  if (params.search?.trim()) {
    const qPattern = `%${params.search.trim()}%`;
    sqlFilters.push(
      Prisma.sql`(c.name ILIKE ${qPattern} OR COALESCE(c.email, '') ILIKE ${qPattern} OR COALESCE(c.phone, '') ILIKE ${qPattern} OR COALESCE(c.alternative_phone, '') ILIKE ${qPattern})`
    );
  }
  if (params.companyName?.trim()) {
    const namePattern = `%${params.companyName.trim()}%`;
    sqlFilters.push(Prisma.sql`c.name ILIKE ${namePattern}`);
  }
  if (params.issueDate?.trim()) {
    const dt = parseOptionalDateOnly(params.issueDate);
    if (dt) sqlFilters.push(Prisma.sql`c.issue_date = ${dt}`);
  }
  if (params.expiryDate?.trim()) {
    const dt = parseOptionalDateOnly(params.expiryDate);
    if (dt) sqlFilters.push(Prisma.sql`c.expiry_date = ${dt}`);
  }

  const whereSql = Prisma.join(sqlFilters, " AND ");

  interface CompanyListRow {
    id: string;
    name: string;
    email: string | null;
    phone: string | null;
    alternative_phone: string | null;
    issue_date: Date | null;
    expiry_date: Date | null;
    trade_licence_date: Date | null;
    e_channel_issue_date: Date | null;
    e_channel_date: Date | null;
    establishment_card_date: Date | null;
    tenancy_date: Date | null;
    created_date: Date;
    updated_date: Date;
    created_by: string;
    latest_updated_by: string;
    owner_count: number;
    employee_count: number;
    doc_dates: Array<{ category: string; expiryDate: string | null }> | null;
    total_count?: number;
  }

  const mapCompanyListRow = (row: CompanyListRow) => {
    const docDates = Array.isArray(row.doc_dates) ? row.doc_dates : [];
    const tradeLicenceDoc = docDates.find((d) => d.category === "TRADE_LICENCE");
    const parsedDocExpiries = docDates
      .map((d) => parseOptionalDateOnly(d.expiryDate))
      .filter((d): d is Date => d !== null);
    const effectiveTradeLicenceDate =
      parseOptionalDateOnly(tradeLicenceDoc?.expiryDate) ??
      row.trade_licence_date;

    const allDates = [
      row.expiry_date,
      row.trade_licence_date,
      row.e_channel_date,
      row.establishment_card_date,
      row.tenancy_date,
      ...parsedDocExpiries,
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
      id: row.id,
      name: row.name,
      email: row.email ?? "",
      phone: row.phone ?? "",
      alternativePhone: row.alternative_phone ?? "",
      issueDate: formatDateOnly(row.issue_date),
      expiryDate: formatDateOnly(row.expiry_date),
      tradeLicenceDate: formatDateOnly(effectiveTradeLicenceDate),
      eChannelIssueDate: formatDateOnly(row.e_channel_issue_date),
      eChannelDate: formatDateOnly(row.e_channel_date),
      establishmentCardDate: formatDateOnly(row.establishment_card_date),
      tenancyDate: formatDateOnly(row.tenancy_date),
      created_date: new Date(row.created_date).toISOString(),
      updated_date: new Date(row.updated_date).toISOString(),
      created_by: row.created_by,
      latest_updated_by: row.latest_updated_by,
      ownerCount: Number(row.owner_count ?? 0),
      employeeCount: Number(row.employee_count ?? 0),
      expiryIndicator: indicator,
      hasExpiredDocs,
      hasUpcomingDocs,
    };
  };

  if (!hasComputedExpiryFilter) {
    const skip = (params.page - 1) * params.limit;
    const rows = await prisma.$queryRaw<CompanyListRow[]>`
      SELECT
        c.id,
        c.name,
        c.email,
        c.phone,
        c.alternative_phone,
        c.issue_date,
        c.expiry_date,
        c.trade_licence_date,
        c.e_channel_issue_date,
        c.e_channel_date,
        c.establishment_card_date,
        c.tenancy_date,
        c.created_date,
        c.updated_date,
        c.created_by,
        c.latest_updated_by,
        COUNT(*) OVER()::int AS total_count,
        COALESCE(oc.cnt, 0)::int AS owner_count,
        COALESCE(ec.cnt, 0)::int AS employee_count,
        COALESCE(dd.items, '[]'::json) AS doc_dates
      FROM companies c
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::int AS cnt
        FROM company_owners o
        WHERE o.company_id = c.id AND o.is_deleted = false
      ) oc ON true
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::int AS cnt
        FROM employees e
        WHERE e.company_id = c.id AND e.is_deleted = false
      ) ec ON true
      LEFT JOIN LATERAL (
        SELECT json_agg(
          json_build_object(
            'category', d.category::text,
            'expiryDate', to_char(d.expiry_date, 'YYYY-MM-DD')
          )
        ) AS items
        FROM documents d
        WHERE d.company_id = c.id
          AND d.is_deleted = false
          AND d.expiry_date IS NOT NULL
      ) dd ON true
      WHERE ${whereSql}
      ORDER BY ${orderCol} ${orderDir} NULLS LAST, c.id ASC
      LIMIT ${params.limit}
      OFFSET ${skip}
    `;

    const total = rows[0]?.total_count ?? 0;
    return {
      items: rows.map(mapCompanyListRow),
      meta: {
        page: params.page,
        limit: params.limit,
        total: Number(total),
        totalPages: Math.max(1, Math.ceil(Number(total) / params.limit)),
      },
    };
  }

  const rows = await prisma.$queryRaw<CompanyListRow[]>`
    SELECT
      c.id,
      c.name,
      c.email,
      c.phone,
      c.alternative_phone,
      c.issue_date,
      c.expiry_date,
      c.trade_licence_date,
      c.e_channel_issue_date,
      c.e_channel_date,
      c.establishment_card_date,
      c.tenancy_date,
      c.created_date,
      c.updated_date,
      c.created_by,
      c.latest_updated_by,
      COALESCE(oc.cnt, 0)::int AS owner_count,
      COALESCE(ec.cnt, 0)::int AS employee_count,
      COALESCE(dd.items, '[]'::json) AS doc_dates
    FROM companies c
    LEFT JOIN LATERAL (
      SELECT COUNT(*)::int AS cnt
      FROM company_owners o
      WHERE o.company_id = c.id AND o.is_deleted = false
    ) oc ON true
    LEFT JOIN LATERAL (
      SELECT COUNT(*)::int AS cnt
      FROM employees e
      WHERE e.company_id = c.id AND e.is_deleted = false
    ) ec ON true
    LEFT JOIN LATERAL (
      SELECT json_agg(
        json_build_object(
          'category', d.category::text,
          'expiryDate', to_char(d.expiry_date, 'YYYY-MM-DD')
        )
      ) AS items
      FROM documents d
      WHERE d.company_id = c.id
        AND d.is_deleted = false
        AND d.expiry_date IS NOT NULL
    ) dd ON true
    WHERE ${whereSql}
    ORDER BY ${orderCol} ${orderDir} NULLS LAST, c.id ASC
  `;

  const enriched = rows.map(mapCompanyListRow);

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
  interface CompanyDetailsRow {
    id: string;
    name: string;
    email: string | null;
    phone: string | null;
    alternative_phone: string | null;
    issue_date: Date | null;
    expiry_date: Date | null;
    trade_licence_date: Date | null;
    e_channel_issue_date: Date | null;
    e_channel_date: Date | null;
    establishment_card_date: Date | null;
    tenancy_date: Date | null;
    created_date: Date;
    updated_date: Date;
    created_by: string;
    latest_updated_by: string;
    owners: Array<{
      id: string;
      companyId: string;
      name: string;
      phone: string;
      email: string;
      emiratesId: string;
      emiratesIdCopy: ReturnType<typeof serializeDocument> | null;
      passportCopy: ReturnType<typeof serializeDocument> | null;
      created_date: string;
      updated_date: string;
      created_by: string;
      latest_updated_by: string;
    }>;
    additional_fields: Array<{
      id: string;
      companyId: string;
      title: string;
      username: string;
      hasPassword: boolean;
      maskedPassword: string;
      created_date: string;
      updated_date: string;
      created_by: string;
      latest_updated_by: string;
    }>;
    documents: Array<{
      id: string;
      entityType: "COMPANY" | "EMPLOYEE";
      companyId: string | null;
      employeeId: string | null;
      category: DocumentCategory;
      resourceType: "IMAGE" | "RAW";
      originalFilename: string;
      mimeType: string;
      fileSize: number;
      issueDate: string | null;
      expiryDate: string | null;
      created_date: string;
      updated_date: string;
      created_by: string;
      latest_updated_by: string;
    }>;
    employee_count: number;
    notifications: Array<{
      id: string;
      entityType: "COMPANY" | "EMPLOYEE";
      companyId: string | null;
      companyName: string | null;
      employeeId: string | null;
      employeeName: string | null;
      documentId: string | null;
      documentCategory: string;
      documentLabel: string;
      milestone: string;
      severity: string;
      title: string;
      message: string;
      expiryDate: string | null;
      daysRemaining: number;
      isRead: boolean;
      readAt: string | null;
      readBy: string | null;
      status: string;
      created_date: string;
      updated_date: string;
      created_by: string;
      latest_updated_by: string;
    }>;
  }

  const rows = await prisma.$queryRaw<CompanyDetailsRow[]>`
    SELECT
      c.id,
      c.name,
      c.email,
      c.phone,
      c.alternative_phone,
      c.issue_date,
      c.expiry_date,
      c.trade_licence_date,
      c.e_channel_issue_date,
      c.e_channel_date,
      c.establishment_card_date,
      c.tenancy_date,
      c.created_date,
      c.updated_date,
      c.created_by,
      c.latest_updated_by,
      COALESCE((
        SELECT json_agg(
          json_build_object(
            'id', o.id,
            'companyId', o.company_id,
            'name', o.name,
            'phone', COALESCE(o.phone, ''),
            'email', COALESCE(o.email, ''),
            'emiratesId', COALESCE(o.emirates_id, ''),
            'emiratesIdCopy', (
              SELECT json_build_object(
                'id', od.id,
                'entityType', od.entity_type::text,
                'companyId', od.company_id,
                'employeeId', od.employee_id,
                'companyOwnerId', od.company_owner_id,
                'category', od.category::text,
                'resourceType', od.resource_type::text,
                'originalFilename', od.original_filename,
                'mimeType', od.mime_type,
                'fileSize', od.file_size,
                'issueDate', to_char(od.issue_date, 'YYYY-MM-DD'),
                'expiryDate', to_char(od.expiry_date, 'YYYY-MM-DD'),
                'created_date', to_char(od.created_date, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                'updated_date', to_char(od.updated_date, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                'created_by', od.created_by,
                'latest_updated_by', od.latest_updated_by
              )
              FROM documents od
              WHERE od.company_owner_id = o.id
                AND od.entity_type = 'COMPANY_OWNER'
                AND od.category = 'EMIRATES_ID_COPY'
                AND od.is_deleted = false
              ORDER BY od.created_date DESC
              LIMIT 1
            ),
            'passportCopy', (
              SELECT json_build_object(
                'id', od.id,
                'entityType', od.entity_type::text,
                'companyId', od.company_id,
                'employeeId', od.employee_id,
                'companyOwnerId', od.company_owner_id,
                'category', od.category::text,
                'resourceType', od.resource_type::text,
                'originalFilename', od.original_filename,
                'mimeType', od.mime_type,
                'fileSize', od.file_size,
                'issueDate', to_char(od.issue_date, 'YYYY-MM-DD'),
                'expiryDate', to_char(od.expiry_date, 'YYYY-MM-DD'),
                'created_date', to_char(od.created_date, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                'updated_date', to_char(od.updated_date, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                'created_by', od.created_by,
                'latest_updated_by', od.latest_updated_by
              )
              FROM documents od
              WHERE od.company_owner_id = o.id
                AND od.entity_type = 'COMPANY_OWNER'
                AND od.category = 'PASSPORT_COPY'
                AND od.is_deleted = false
              ORDER BY od.created_date DESC
              LIMIT 1
            ),
            'created_date', to_char(o.created_date, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'updated_date', to_char(o.updated_date, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'created_by', o.created_by,
            'latest_updated_by', o.latest_updated_by
          )
          ORDER BY o.created_date ASC
        )
        FROM company_owners o
        WHERE o.company_id = c.id AND o.is_deleted = false
      ), '[]'::json) AS owners,
      COALESCE((
        SELECT json_agg(
          json_build_object(
            'id', af.id,
            'companyId', af.company_id,
            'title', af.title,
            'username', af.username,
            'hasPassword', (af.password_encrypted IS NOT NULL AND af.password_encrypted <> ''),
            'maskedPassword', CASE WHEN af.password_encrypted IS NOT NULL AND af.password_encrypted <> '' THEN '••••••••' ELSE '' END,
            'created_date', to_char(af.created_date, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'updated_date', to_char(af.updated_date, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'created_by', af.created_by,
            'latest_updated_by', af.latest_updated_by
          )
          ORDER BY af.created_date ASC
        )
        FROM company_additional_fields af
        WHERE af.company_id = c.id
      ), '[]'::json) AS additional_fields,
      COALESCE((
        SELECT json_agg(
          json_build_object(
            'id', d.id,
            'entityType', d.entity_type::text,
            'companyId', d.company_id,
            'employeeId', d.employee_id,
            'category', d.category::text,
            'resourceType', d.resource_type::text,
            'originalFilename', d.original_filename,
            'mimeType', d.mime_type,
            'fileSize', d.file_size,
            'issueDate', to_char(d.issue_date, 'YYYY-MM-DD'),
            'expiryDate', to_char(d.expiry_date, 'YYYY-MM-DD'),
            'created_date', to_char(d.created_date, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'updated_date', to_char(d.updated_date, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'created_by', d.created_by,
            'latest_updated_by', d.latest_updated_by
          )
          ORDER BY d.created_date DESC
        )
        FROM documents d
        WHERE d.company_id = c.id
          AND d.is_deleted = false
          AND d.entity_type = 'COMPANY'
      ), '[]'::json) AS documents,
      (
        SELECT COUNT(*)::int
        FROM employees e
        WHERE e.company_id = c.id AND e.is_deleted = false
      ) AS employee_count,
      COALESCE((
        SELECT json_agg(
          json_build_object(
            'id', n.id,
            'entityType', n.entity_type::text,
            'companyId', n.company_id,
            'companyName', nc.name,
            'employeeId', n.employee_id,
            'employeeName', ne.name,
            'documentId', n.document_id,
            'documentCategory', n.document_category,
            'documentLabel', n.document_label,
            'milestone', n.milestone::text,
            'severity', n.severity::text,
            'title', n.title,
            'message', n.message,
            'expiryDate', to_char(n.expiry_date, 'YYYY-MM-DD'),
            'daysRemaining', n.days_remaining,
            'isRead', n.is_read,
            'readAt', CASE WHEN n.read_at IS NOT NULL THEN to_char(n.read_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ELSE NULL END,
            'readBy', n.read_by,
            'status', n.status::text,
            'created_date', to_char(n.created_date, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'updated_date', to_char(n.updated_date, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'created_by', n.created_by,
            'latest_updated_by', n.latest_updated_by
          )
          ORDER BY n.is_read ASC, n.created_date DESC
        )
        FROM notifications n
        LEFT JOIN companies nc ON nc.id = n.company_id
        LEFT JOIN employees ne ON ne.id = n.employee_id
        WHERE n.company_id = c.id AND n.status = 'ACTIVE'
      ), '[]'::json) AS notifications
    FROM companies c
    WHERE c.id = ${companyId}::uuid AND c.is_deleted = false
    LIMIT 1
  `;

  const row = rows[0];
  if (!row) {
    throw new NotFoundError("Company not found");
  }

  const serializedDocs = Array.isArray(row.documents) ? row.documents : [];
  const docDates = serializedDocs
    .map((d) => parseOptionalDateOnly(d.expiryDate))
    .filter((d): d is Date => d !== null);

  const companyDocDates = [
    row.expiry_date,
    row.trade_licence_date,
    row.e_channel_date,
    row.establishment_card_date,
    row.tenancy_date,
    ...docDates,
  ];

  const expiredDocuments = companyDocDates.filter(
    (d) => d !== null && getDaysRemainingInTimezone(d) < 0
  ).length;

  const upcomingExpiries = companyDocDates.filter((d) => {
    if (!d) return false;
    const days = getDaysRemainingInTimezone(d);
    return days >= 0 && days <= 30;
  }).length;

  const categoryStatus = REQUIRED_COMPANY_DOCUMENT_CATEGORIES.map((category) => {
    const doc = serializedDocs.find((d) => d.category === category) ?? null;
    return {
      category,
      uploaded: Boolean(doc),
      document: doc,
    };
  });
  const ownedDocumentStatus = OWNED_COMPANY_DOCUMENT_CATEGORIES.map(
    (category) => {
      const doc = serializedDocs.find((d) => d.category === category) ?? null;
      return {
        category,
        uploaded: Boolean(doc),
        document: doc,
      };
    }
  );

  const notifications = Array.isArray(row.notifications)
    ? row.notifications
    : [];

  return {
    company: {
      id: row.id,
      name: row.name,
      email: row.email ?? "",
      phone: row.phone ?? "",
      alternativePhone: row.alternative_phone ?? "",
      issueDate: formatDateOnly(row.issue_date),
      expiryDate: formatDateOnly(row.expiry_date),
      tradeLicenceDate: formatDateOnly(row.trade_licence_date),
      eChannelIssueDate: formatDateOnly(row.e_channel_issue_date),
      eChannelDate: formatDateOnly(row.e_channel_date),
      establishmentCardDate: formatDateOnly(row.establishment_card_date),
      tenancyDate: formatDateOnly(row.tenancy_date),
      created_date: new Date(row.created_date).toISOString(),
      updated_date: new Date(row.updated_date).toISOString(),
      created_by: row.created_by,
      latest_updated_by: row.latest_updated_by,
    },
    owners: Array.isArray(row.owners) ? row.owners : [],
    additionalFields: Array.isArray(row.additional_fields)
      ? row.additional_fields
      : [],
    documents: serializedDocs,
    categoryStatus,
    ownedDocumentStatus,
    notifications,
    summary: {
      totalEmployees: Number(row.employee_count ?? 0),
      activeAlerts: notifications.length,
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
    eChannelIssueDate?: string | null;
    eChannelDate?: string | null;
    establishmentCardDate?: string | null;
    tenancyDate?: string | null;
    owners?: Array<{
      name: string;
      phone?: string;
      email?: string;
      emiratesId?: string;
    }>;
    additionalFields?: Array<{
      title: string;
      username: string;
      password: string;
    }>;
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
        eChannelIssueDate: parseOptionalDateOnly(data.eChannelIssueDate),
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
                title: field.title.trim(),
                username: field.username.trim(),
                passwordEncrypted: field.password
                  ? encryptCredentialSecret(field.password)
                  : null,
                createdBy: actor.email,
                latestUpdatedBy: actor.email,
              })),
            }
          : undefined,
      },
      include: {
        owners: {
          where: { isDeleted: false },
          orderBy: { createdDate: "asc" },
        },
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

  return {
    ...serializeCompany(company),
    owners: company.owners.map((owner) => serializeCompanyOwner(owner)),
  };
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
    eChannelIssueDate?: string | null;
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
        ...(data.issueDate !== undefined
          ? { issueDate: parseOptionalDateOnly(data.issueDate) }
          : {}),
        ...(data.expiryDate !== undefined
          ? { expiryDate: parseOptionalDateOnly(data.expiryDate) }
          : {}),
        ...(data.tradeLicenceDate !== undefined
          ? { tradeLicenceDate: parseOptionalDateOnly(data.tradeLicenceDate) }
          : {}),
        ...(data.eChannelIssueDate !== undefined
          ? { eChannelIssueDate: parseOptionalDateOnly(data.eChannelIssueDate) }
          : {}),
        ...(data.eChannelDate !== undefined
          ? { eChannelDate: parseOptionalDateOnly(data.eChannelDate) }
          : {}),
        ...(data.establishmentCardDate !== undefined
          ? {
              establishmentCardDate: parseOptionalDateOnly(
                data.establishmentCardDate
              ),
            }
          : {}),
        ...(data.tenancyDate !== undefined
          ? { tenancyDate: parseOptionalDateOnly(data.tenancyDate) }
          : {}),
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

export async function updateCompanyEChannelDates(
  actor: { id: string; email: string },
  companyId: string,
  data: { issueDate?: string | null; expiryDate?: string | null },
  ipAddress?: string
) {
  const existing = await prisma.company.findFirst({
    where: { id: companyId, isDeleted: false },
  });
  if (!existing) {
    throw new NotFoundError("Company not found");
  }

  const nextIssueDate =
    data.issueDate !== undefined
      ? parseOptionalDateOnly(data.issueDate)
      : existing.eChannelIssueDate;
  const nextExpiryDate =
    data.expiryDate !== undefined
      ? parseOptionalDateOnly(data.expiryDate)
      : existing.eChannelDate;

  const prevExpiryStr = formatDateOnly(existing.eChannelDate);
  const nextExpiryStr = formatDateOnly(nextExpiryDate);

  const result = await prisma.$transaction(async (tx) => {
    const [updatedCompany, existingDoc] = await Promise.all([
      tx.company.update({
        where: { id: companyId },
        data: {
          eChannelIssueDate: nextIssueDate,
          eChannelDate: nextExpiryDate,
          latestUpdatedBy: actor.email,
        },
      }),
      tx.document.findFirst({
        where: {
          companyId,
          entityType: "COMPANY",
          category: "E_CHANNEL",
          isDeleted: false,
        },
        orderBy: { createdDate: "desc" },
      }),
    ]);

    const updatedDocPromise = existingDoc
      ? tx.document.update({
          where: { id: existingDoc.id },
          data: {
            issueDate: nextIssueDate,
            expiryDate: nextExpiryDate,
            latestUpdatedBy: actor.email,
          },
        })
      : Promise.resolve(null);

    const [updatedDoc] = await Promise.all([
      updatedDocPromise,
      recordAuditLog(
        {
          adminId: actor.id,
          adminEmail: actor.email,
          action: "E_CHANNEL_DATES_UPDATED",
          entityType: "Company",
          entityId: companyId,
          oldValues: {
            eChannelIssueDate: formatDateOnly(existing.eChannelIssueDate),
            eChannelDate: prevExpiryStr,
          },
          newValues: {
            eChannelIssueDate: formatDateOnly(nextIssueDate),
            eChannelDate: nextExpiryStr,
          },
          ipAddress,
        },
        tx
      ),
    ]);

    return { updatedCompany, updatedDoc };
  });

  if (prevExpiryStr !== nextExpiryStr) {
    await markObsoleteNotificationsForTarget({
      entityType: "COMPANY",
      companyId,
      documentCategory: "E_CHANNEL",
      currentExpiryDate: nextExpiryDate,
      actorEmail: actor.email,
    });
    if (nextExpiryDate) {
      scheduleBackgroundExpirySync(actor.email, { companyId });
    }
  }

  return {
    company: serializeCompany(result.updatedCompany),
    document: result.updatedDoc ? serializeDocument(result.updatedDoc) : null,
  };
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
    await Promise.all([
      tx.company.update({
        where: { id: companyId },
        data: {
          isDeleted: true,
          deletedAt: now,
          deletedBy: actor.email,
          latestUpdatedBy: actor.email,
        },
      }),
      tx.notification.updateMany({
        where: { companyId, status: "ACTIVE" },
        data: { status: "OBSOLETE", latestUpdatedBy: actor.email },
      }),
      recordAuditLog(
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
      ),
    ]);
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
    include: {
      documents: {
        where: { isDeleted: false, entityType: "COMPANY_OWNER" },
        orderBy: { createdDate: "desc" },
      },
    },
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
      include: {
        documents: {
          where: { isDeleted: false, entityType: "COMPANY_OWNER" },
          orderBy: { createdDate: "desc" },
        },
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
  data: { title: string; username: string; password: string },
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
        title: data.title.trim(),
        username: data.username.trim(),
        passwordEncrypted: encryptCredentialSecret(data.password),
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
          title: created.title,
          username: created.username,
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
  data: { title: string; username: string; password?: string },
  ipAddress?: string
) {
  const existing = await prisma.companyAdditionalField.findFirst({
    where: { id: fieldId, companyId },
  });
  if (!existing) throw new NotFoundError("Additional field not found");

  const nextPasswordEncrypted =
    data.password && data.password.length > 0
      ? encryptCredentialSecret(data.password)
      : existing.passwordEncrypted;

  const updated = await prisma.$transaction(async (tx) => {
    const field = await tx.companyAdditionalField.update({
      where: { id: fieldId },
      data: {
        title: data.title.trim(),
        username: data.username.trim(),
        passwordEncrypted: nextPasswordEncrypted,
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
          title: existing.title,
          username: existing.username,
        },
        newValues: {
          title: field.title,
          username: field.username,
          passwordUpdated: Boolean(data.password && data.password.length > 0),
        },
        ipAddress,
      },
      tx
    );

    return field;
  });

  return serializeCompanyAdditionalField(updated);
}

export async function revealCompanyAdditionalFieldPassword(
  actor: { id: string; email: string },
  companyId: string,
  fieldId: string,
  ipAddress?: string
): Promise<{ id: string; password: string }> {
  const existing = await prisma.companyAdditionalField.findFirst({
    where: { id: fieldId, companyId, company: { isDeleted: false } },
  });
  if (!existing) throw new NotFoundError("Additional field not found");

  const password = decryptCredentialSecret(existing.passwordEncrypted);

  await recordAuditLog({
    adminId: actor.id,
    adminEmail: actor.email,
    action: "COMPANY_FIELD_PASSWORD_REVEALED",
    entityType: "CompanyAdditionalField",
    entityId: fieldId,
    newValues: {
      companyId,
      title: existing.title,
    },
    ipAddress,
  });

  return { id: existing.id, password };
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
          title: existing.title,
          username: existing.username,
        },
        ipAddress,
      },
      tx
    );
  });
}
