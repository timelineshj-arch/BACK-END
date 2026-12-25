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
  "EMIRATES_ID",
  "PASSPORT",
  "LABOUR_CARD",
  "RESIDENCY",
  "PHOTO",
  "CONTRACT",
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
  const sqlFilters: Prisma.Sql[] = [
    Prisma.sql`e.is_deleted = false`,
    Prisma.sql`c.is_deleted = false`,
  ];

  if (params.companyId) {
    sqlFilters.push(Prisma.sql`e.company_id = ${params.companyId}::uuid`);
  }

  if (params.search?.trim()) {
    const qPattern = `%${params.search.trim()}%`;
    sqlFilters.push(
      Prisma.sql`(e.name ILIKE ${qPattern} OR COALESCE(e.email, '') ILIKE ${qPattern} OR COALESCE(e.phone, '') ILIKE ${qPattern})`
    );
  }

  const whereSql = Prisma.join(sqlFilters, " AND ");
  const orderColMap: Record<"name" | "expiryDate" | "createdDate", Prisma.Sql> =
    {
      name: Prisma.sql`e.name`,
      expiryDate: Prisma.sql`e.expiry_date`,
      createdDate: Prisma.sql`e.created_date`,
    };
  const orderCol = orderColMap[params.sortBy] ?? Prisma.sql`e.created_date`;
  const orderDir =
    params.sortOrder === "asc" ? Prisma.sql`ASC` : Prisma.sql`DESC`;

  interface EmployeeListRow {
    id: string;
    company_id: string;
    company_name: string;
    name: string;
    email: string | null;
    phone: string | null;
    issue_date: Date | null;
    expiry_date: Date | null;
    labour_card_number: string | null;
    emirates_id_number: string | null;
    created_date: Date;
    updated_date: Date;
    created_by: string;
    latest_updated_by: string;
    docs: Array<{
      id: string;
      category: DocumentCategory;
      issueDate: string | null;
      expiryDate: string | null;
    }> | null;
    total_count?: number;
  }

  const mapEmployeeRow = (row: EmployeeListRow) => {
    const docs = Array.isArray(row.docs) ? row.docs : [];
    const docDates = [
      row.expiry_date,
      ...docs.map((d) => parseOptionalDateOnly(d.expiryDate)),
    ];
    const expiryIndicator = computeEmployeeExpiryStatus(docDates);
    const uploadedCategories = new Set(docs.map((d) => d.category));
    const missingDocumentsCount = REQUIRED_EMPLOYEE_DOCUMENT_CATEGORIES.filter(
      (cat) => !uploadedCategories.has(cat)
    ).length;

    const emiratesIdDoc = docs.find((d) => d.category === "EMIRATES_ID");
    const labourCardDoc = docs.find((d) => d.category === "LABOUR_CARD");
    const emiratesIdExpiryDate = emiratesIdDoc?.expiryDate ?? null;
    const labourCardExpiryDate = labourCardDoc?.expiryDate ?? null;
    const labourCardIssueDate = labourCardDoc?.issueDate ?? null;
    const labourCardDate = labourCardExpiryDate ?? labourCardIssueDate ?? null;

    return {
      id: row.id,
      companyId: row.company_id,
      companyName: row.company_name,
      name: row.name,
      email: row.email ?? "",
      phone: row.phone ?? "",
      issueDate: formatDateOnly(row.issue_date),
      expiryDate: formatDateOnly(row.expiry_date),
      emiratesIdExpiryDate,
      labourCardDate,
      labourCardIssueDate,
      labourCardExpiryDate,
      labourCardNumber: row.labour_card_number ?? "",
      emiratesIdNumber: row.emirates_id_number ?? "",
      created_date: new Date(row.created_date).toISOString(),
      updated_date: new Date(row.updated_date).toISOString(),
      created_by: row.created_by,
      latest_updated_by: row.latest_updated_by,
      expiryIndicator,
      documentCount: docs.length,
      missingDocumentsCount,
      uploadedCategories: Array.from(uploadedCategories),
    };
  };

  const hasComputedFilter =
    (params.expiryStatus && params.expiryStatus !== "all") ||
    Boolean(params.documentCategory);

  if (!hasComputedFilter) {
    const skip = (params.page - 1) * params.limit;
    const rows = await prisma.$queryRaw<EmployeeListRow[]>`
      SELECT
        e.id,
        e.company_id,
        c.name AS company_name,
        e.name,
        e.email,
        e.phone,
        e.issue_date,
        e.expiry_date,
        e.labour_card_number,
        e.emirates_id_number,
        e.created_date,
        e.updated_date,
        e.created_by,
        e.latest_updated_by,
        COUNT(*) OVER()::int AS total_count,
        COALESCE(dl.items, '[]'::json) AS docs
      FROM employees e
      INNER JOIN companies c ON c.id = e.company_id
      LEFT JOIN LATERAL (
        SELECT json_agg(
          json_build_object(
            'id', d.id,
            'category', d.category::text,
            'issueDate', to_char(d.issue_date, 'YYYY-MM-DD'),
            'expiryDate', to_char(d.expiry_date, 'YYYY-MM-DD')
          )
        ) AS items
        FROM documents d
        WHERE d.employee_id = e.id AND d.is_deleted = false
      ) dl ON true
      WHERE ${whereSql}
      ORDER BY ${orderCol} ${orderDir} NULLS LAST, e.id ASC
      LIMIT ${params.limit}
      OFFSET ${skip}
    `;

    const total = Number(rows[0]?.total_count ?? 0);
    return {
      items: rows.map(mapEmployeeRow),
      meta: {
        page: params.page,
        limit: params.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / params.limit)),
      },
    };
  }

  const rows = await prisma.$queryRaw<EmployeeListRow[]>`
    SELECT
      e.id,
      e.company_id,
      c.name AS company_name,
      e.name,
      e.email,
      e.phone,
      e.issue_date,
      e.expiry_date,
      e.labour_card_number,
      e.emirates_id_number,
      e.created_date,
      e.updated_date,
      e.created_by,
      e.latest_updated_by,
      COALESCE(dl.items, '[]'::json) AS docs
    FROM employees e
    INNER JOIN companies c ON c.id = e.company_id
    LEFT JOIN LATERAL (
      SELECT json_agg(
        json_build_object(
          'id', d.id,
          'category', d.category::text,
          'issueDate', to_char(d.issue_date, 'YYYY-MM-DD'),
          'expiryDate', to_char(d.expiry_date, 'YYYY-MM-DD')
        )
      ) AS items
      FROM documents d
      WHERE d.employee_id = e.id AND d.is_deleted = false
    ) dl ON true
    WHERE ${whereSql}
    ORDER BY ${orderCol} ${orderDir} NULLS LAST, e.id ASC
  `;

  const enriched = rows.map(mapEmployeeRow);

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
  interface EmployeeDetailsRow {
    id: string;
    company_id: string;
    company_name: string;
    name: string;
    email: string | null;
    phone: string | null;
    issue_date: Date | null;
    expiry_date: Date | null;
    labour_card_number: string | null;
    emirates_id_number: string | null;
    created_date: Date;
    updated_date: Date;
    created_by: string;
    latest_updated_by: string;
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

  const rows = await prisma.$queryRaw<EmployeeDetailsRow[]>`
    SELECT
      e.id,
      e.company_id,
      c.name AS company_name,
      e.name,
      e.email,
      e.phone,
      e.issue_date,
      e.expiry_date,
      e.labour_card_number,
      e.emirates_id_number,
      e.created_date,
      e.updated_date,
      e.created_by,
      e.latest_updated_by,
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
        WHERE d.employee_id = e.id
          AND d.is_deleted = false
          AND d.entity_type = 'EMPLOYEE'
      ), '[]'::json) AS documents,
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
        WHERE n.employee_id = e.id AND n.status = 'ACTIVE'
      ), '[]'::json) AS notifications
    FROM employees e
    INNER JOIN companies c ON c.id = e.company_id
    WHERE e.id = ${employeeId}::uuid
      AND e.is_deleted = false
      AND c.is_deleted = false
    LIMIT 1
  `;

  const row = rows[0];
  if (!row) {
    throw new NotFoundError("Employee not found");
  }

  const docs = Array.isArray(row.documents) ? row.documents : [];
  const emiratesIdDoc = docs.find((d) => d.category === "EMIRATES_ID");
  const labourCardDoc = docs.find((d) => d.category === "LABOUR_CARD");
  const emiratesIdExpiryDate = emiratesIdDoc?.expiryDate ?? null;
  const labourCardExpiryDate = labourCardDoc?.expiryDate ?? null;
  const labourCardIssueDate = labourCardDoc?.issueDate ?? null;
  const labourCardDate = labourCardExpiryDate ?? labourCardIssueDate ?? null;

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
    employee: {
      id: row.id,
      companyId: row.company_id,
      companyName: row.company_name,
      name: row.name,
      email: row.email ?? "",
      phone: row.phone ?? "",
      issueDate: formatDateOnly(row.issue_date),
      expiryDate: formatDateOnly(row.expiry_date),
      emiratesIdExpiryDate,
      labourCardDate,
      labourCardIssueDate,
      labourCardExpiryDate,
      labourCardNumber: row.labour_card_number ?? "",
      emiratesIdNumber: row.emirates_id_number ?? "",
      created_date: new Date(row.created_date).toISOString(),
      updated_date: new Date(row.updated_date).toISOString(),
      created_by: row.created_by,
      latest_updated_by: row.latest_updated_by,
    },
    company: { id: row.company_id, name: row.company_name },
    documents: docs,
    categoryStatus,
    notifications: Array.isArray(row.notifications) ? row.notifications : [],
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
      include: {
        company: { select: { id: true, name: true } },
        documents: {
          where: { isDeleted: false },
          select: { category: true, issueDate: true, expiryDate: true },
        },
      },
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
        ...(data.issueDate !== undefined
          ? { issueDate: parseOptionalDateOnly(data.issueDate) }
          : {}),
        ...(data.expiryDate !== undefined
          ? { expiryDate: parseOptionalDateOnly(data.expiryDate) }
          : {}),
        labourCardNumber: data.labourCardNumber?.trim() || null,
        emiratesIdNumber: data.emiratesIdNumber?.trim() || null,
        latestUpdatedBy: actor.email,
      },
      include: {
        company: { select: { id: true, name: true } },
        documents: {
          where: { isDeleted: false },
          select: { category: true, issueDate: true, expiryDate: true },
        },
      },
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
