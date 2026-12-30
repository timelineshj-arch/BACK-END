import { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma";
import { AuthenticatedAdmin, Permission } from "../types/permissions";
import {
  addDaysToDateOnly,
  formatDateOnly,
  getDaysRemainingInTimezone,
  getTodayDateInTimezone,
} from "../utils/date";
import { getDocumentCategoryLabel } from "./expiry.service";

function hasPerm(admin: AuthenticatedAdmin, perm: Permission): boolean {
  return admin.role === "SUPER_ADMIN" || admin.permissions.includes(perm);
}

interface SummaryAggregateRow {
  total_companies: number;
  total_employees: number;
  total_works: number;
  pending_works: number;
  completed_works: number;
  under_process_works: number;
  approved_works: number;
  rejected_works: number;
  returned_to_modify_works: number;
  active_alerts: number;
}

export async function getDashboardSummary(admin: AuthenticatedAdmin) {
  const canViewCompanies = hasPerm(admin, "companies.view");
  const canViewEmployees = hasPerm(admin, "employees.view");
  const canViewWorks = hasPerm(admin, "works.view");
  const canViewNotifications = hasPerm(admin, "notifications.view");

  const rows = await prisma.$queryRaw<SummaryAggregateRow[]>`
    SELECT
      (SELECT COUNT(*)::int FROM companies WHERE is_deleted = false) AS total_companies,
      (SELECT COUNT(*)::int FROM employees e INNER JOIN companies c ON c.id = e.company_id WHERE e.is_deleted = false AND c.is_deleted = false) AS total_employees,
      (SELECT COUNT(*)::int FROM works w LEFT JOIN companies c ON c.id = w.company_id WHERE w.is_deleted = false AND (w.company_id IS NULL OR c.is_deleted = false)) AS total_works,
      (SELECT COUNT(*)::int FROM works w LEFT JOIN companies c ON c.id = w.company_id WHERE w.is_deleted = false AND (w.company_id IS NULL OR c.is_deleted = false) AND w.completion_status = 'pending') AS pending_works,
      (SELECT COUNT(*)::int FROM works w LEFT JOIN companies c ON c.id = w.company_id WHERE w.is_deleted = false AND (w.company_id IS NULL OR c.is_deleted = false) AND w.completion_status = 'complete') AS completed_works,
      (SELECT COUNT(*)::int FROM works w LEFT JOIN companies c ON c.id = w.company_id WHERE w.is_deleted = false AND (w.company_id IS NULL OR c.is_deleted = false) AND w.status = 'under_process') AS under_process_works,
      (SELECT COUNT(*)::int FROM works w LEFT JOIN companies c ON c.id = w.company_id WHERE w.is_deleted = false AND (w.company_id IS NULL OR c.is_deleted = false) AND w.status = 'approved') AS approved_works,
      (SELECT COUNT(*)::int FROM works w LEFT JOIN companies c ON c.id = w.company_id WHERE w.is_deleted = false AND (w.company_id IS NULL OR c.is_deleted = false) AND w.status = 'rejected') AS rejected_works,
      (SELECT COUNT(*)::int FROM works w LEFT JOIN companies c ON c.id = w.company_id WHERE w.is_deleted = false AND (w.company_id IS NULL OR c.is_deleted = false) AND w.status = 'returned_to_modify') AS returned_to_modify_works,
      (SELECT COUNT(*)::int FROM notifications WHERE status = 'ACTIVE') AS active_alerts
  `;

  const row = rows[0];

  return {
    visibility: {
      companies: canViewCompanies,
      employees: canViewEmployees,
      works: canViewWorks,
      notifications: canViewNotifications,
    },
    counts: {
      totalCompanies: canViewCompanies ? Number(row?.total_companies ?? 0) : null,
      totalEmployees: canViewEmployees ? Number(row?.total_employees ?? 0) : null,
      totalWorks: canViewWorks ? Number(row?.total_works ?? 0) : null,
      pendingWorks: canViewWorks ? Number(row?.pending_works ?? 0) : null,
      completedWorks: canViewWorks ? Number(row?.completed_works ?? 0) : null,
      underProcessWorks: canViewWorks ? Number(row?.under_process_works ?? 0) : null,
      approvedWorks: canViewWorks ? Number(row?.approved_works ?? 0) : null,
      rejectedWorks: canViewWorks ? Number(row?.rejected_works ?? 0) : null,
      returnedToModifyWorks: canViewWorks
        ? Number(row?.returned_to_modify_works ?? 0)
        : null,
      activeAlerts: canViewNotifications ? Number(row?.active_alerts ?? 0) : null,
    },
  };
}

export async function getDashboardRecentWorks(admin: AuthenticatedAdmin) {
  if (!hasPerm(admin, "works.view")) {
    return { allowed: false, items: [] };
  }

  interface RecentWorkRow {
    id: string;
    legacy_client_id: string | null;
    company_id: string | null;
    custom_company_name: string | null;
    company_name: string;
    title: string | null;
    description: string;
    todo_date: Date;
    completion_status: "pending" | "complete";
    status: "under_process" | "returned_to_modify" | "rejected" | "approved";
    completed_at: Date | null;
    completed_by: string | null;
    created_date: Date;
    updated_date: Date;
    created_by: string;
    latest_updated_by: string;
  }

  const rows = await prisma.$queryRaw<RecentWorkRow[]>`
    SELECT
      w.id,
      w.legacy_client_id,
      w.company_id,
      w.custom_company_name,
      COALESCE(c.name, w.custom_company_name, '') AS company_name,
      w.title,
      w.description,
      w.todo_date,
      w.completion_status::text AS completion_status,
      w.status::text AS status,
      w.completed_at,
      w.completed_by,
      w.created_date,
      w.updated_date,
      w.created_by,
      w.latest_updated_by
    FROM works w
    LEFT JOIN companies c ON c.id = w.company_id
    WHERE w.is_deleted = false AND (w.company_id IS NULL OR c.is_deleted = false)
    ORDER BY w.created_date DESC
    LIMIT 8
  `;

  return {
    allowed: true,
    items: rows.map((w) => ({
      id: w.id,
      legacyClientId: w.legacy_client_id ?? null,
      companyId: w.company_id ?? null,
      customCompanyName: w.custom_company_name ?? null,
      companyName: w.company_name,
      title: w.title ?? null,
      description: w.description,
      todoDate: formatDateOnly(w.todo_date)!,
      completionStatus: w.completion_status,
      status: w.status,
      completedAt: w.completed_at ? new Date(w.completed_at).toISOString() : null,
      completed_by: w.completed_by ?? null,
      created_date: new Date(w.created_date).toISOString(),
      updated_date: new Date(w.updated_date).toISOString(),
      created_by: w.created_by,
      latest_updated_by: w.latest_updated_by,
    })),
  };
}

export interface UpcomingExpiryItem {
  id: string;
  entityType: "COMPANY" | "EMPLOYEE";
  companyId: string;
  companyName: string;
  employeeId: string | null;
  employeeName: string | null;
  documentLabel: string;
  expiryDate: string;
  daysRemaining: number;
}

export async function getDashboardUpcomingExpiries(
  admin: AuthenticatedAdmin
) {
  const canViewCompanies = hasPerm(admin, "companies.view");
  const canViewEmployees = hasPerm(admin, "employees.view");

  if (!canViewCompanies && !canViewEmployees) {
    return { allowed: false, items: [] as UpcomingExpiryItem[] };
  }

  const cutoffDate = addDaysToDateOnly(getTodayDateInTimezone(), 30);

  interface RawExpiryCandidate {
    id: string;
    entity_type: "COMPANY" | "EMPLOYEE";
    company_id: string;
    company_name: string;
    employee_id: string | null;
    employee_name: string | null;
    document_category: string;
    expiry_date: Date;
  }

  const unionParts: Prisma.Sql[] = [];

  if (canViewCompanies) {
    unionParts.push(Prisma.sql`
      SELECT
        'company-' || c.id || '-' || lf.cat AS id,
        'COMPANY' AS entity_type,
        c.id AS company_id,
        c.name AS company_name,
        NULL::uuid AS employee_id,
        NULL::text AS employee_name,
        lf.cat AS document_category,
        lf.exp_date AS expiry_date
      FROM companies c
      CROSS JOIN LATERAL (
        VALUES
          ('COMPANY_EXPIRY', c.expiry_date),
          ('TRADE_LICENCE', c.trade_licence_date),
          ('E_CHANNEL', c.e_channel_date),
          ('ESTABLISHMENT_CARD', c.establishment_card_date),
          ('TENANCY', c.tenancy_date)
      ) AS lf(cat, exp_date)
      WHERE c.is_deleted = false
        AND lf.exp_date IS NOT NULL
        AND lf.exp_date <= ${cutoffDate}
        AND NOT EXISTS (
          SELECT 1 FROM documents d
          WHERE d.company_id = c.id
            AND d.entity_type = 'COMPANY'
            AND d.is_deleted = false
            AND d.expiry_date IS NOT NULL
            AND d.category::text = lf.cat
        )
    `);
    unionParts.push(Prisma.sql`
      SELECT
        'company-doc-' || d.id AS id,
        'COMPANY' AS entity_type,
        c.id AS company_id,
        c.name AS company_name,
        NULL::uuid AS employee_id,
        NULL::text AS employee_name,
        d.category::text AS document_category,
        d.expiry_date AS expiry_date
      FROM documents d
      INNER JOIN companies c ON c.id = d.company_id
      WHERE d.is_deleted = false
        AND d.entity_type = 'COMPANY'
        AND c.is_deleted = false
        AND d.expiry_date IS NOT NULL
        AND d.expiry_date <= ${cutoffDate}
    `);
  }

  if (canViewEmployees) {
    unionParts.push(Prisma.sql`
      SELECT
        'emp-' || e.id || '-EXPIRY' AS id,
        'EMPLOYEE' AS entity_type,
        c.id AS company_id,
        c.name AS company_name,
        e.id AS employee_id,
        e.name AS employee_name,
        'EMPLOYEE_EXPIRY' AS document_category,
        e.expiry_date AS expiry_date
      FROM employees e
      INNER JOIN companies c ON c.id = e.company_id
      WHERE e.is_deleted = false
        AND c.is_deleted = false
        AND e.expiry_date IS NOT NULL
        AND e.expiry_date <= ${cutoffDate}
    `);
    unionParts.push(Prisma.sql`
      SELECT
        'emp-doc-' || d.id AS id,
        'EMPLOYEE' AS entity_type,
        c.id AS company_id,
        c.name AS company_name,
        e.id AS employee_id,
        e.name AS employee_name,
        d.category::text AS document_category,
        d.expiry_date AS expiry_date
      FROM documents d
      INNER JOIN employees e ON e.id = d.employee_id
      INNER JOIN companies c ON c.id = e.company_id
      WHERE d.is_deleted = false
        AND d.entity_type = 'EMPLOYEE'
        AND e.is_deleted = false
        AND c.is_deleted = false
        AND d.expiry_date IS NOT NULL
        AND d.expiry_date <= ${cutoffDate}
    `);
  }

  const combinedSql = Prisma.join(unionParts, " UNION ALL ");
  const candidates = await prisma.$queryRaw<RawExpiryCandidate[]>`
    SELECT * FROM (${combinedSql}) AS exp_candidates
    ORDER BY expiry_date ASC
    LIMIT 12
  `;

  const items: UpcomingExpiryItem[] = candidates.map((row) => ({
    id: row.id,
    entityType: row.entity_type,
    companyId: row.company_id,
    companyName: row.company_name,
    employeeId: row.employee_id,
    employeeName: row.employee_name,
    documentLabel:
      row.document_category === "COMPANY_EXPIRY"
        ? "Company Registration"
        : row.document_category === "EMPLOYEE_EXPIRY"
          ? "Employment / ID"
          : getDocumentCategoryLabel(row.document_category),
    expiryDate: formatDateOnly(row.expiry_date)!,
    daysRemaining: getDaysRemainingInTimezone(row.expiry_date),
  }));

  items.sort((a, b) => a.daysRemaining - b.daysRemaining);
  return { allowed: true, items };
}

export async function getDashboardRecentNotifications(
  admin: AuthenticatedAdmin
) {
  if (!hasPerm(admin, "notifications.view")) {
    return { allowed: false, items: [] };
  }

  interface RecentNotifRow {
    id: string;
    entity_type: "COMPANY" | "EMPLOYEE";
    company_id: string | null;
    company_name: string | null;
    employee_id: string | null;
    employee_name: string | null;
    document_id: string | null;
    document_category: string;
    document_label: string;
    milestone: string;
    severity: string;
    title: string;
    message: string;
    expiry_date: Date;
    days_remaining: number;
    is_read: boolean;
    read_at: Date | null;
    read_by: string | null;
    status: string;
    created_date: Date;
    updated_date: Date;
    created_by: string;
    latest_updated_by: string;
  }

  const rows = await prisma.$queryRaw<RecentNotifRow[]>`
    SELECT
      n.id,
      n.entity_type::text AS entity_type,
      n.company_id,
      c.name AS company_name,
      n.employee_id,
      e.name AS employee_name,
      n.document_id,
      n.document_category,
      n.document_label,
      n.milestone::text AS milestone,
      n.severity::text AS severity,
      n.title,
      n.message,
      n.expiry_date,
      n.days_remaining,
      n.is_read,
      n.read_at,
      n.read_by,
      n.status::text AS status,
      n.created_date,
      n.updated_date,
      n.created_by,
      n.latest_updated_by
    FROM notifications n
    LEFT JOIN companies c ON c.id = n.company_id
    LEFT JOIN employees e ON e.id = n.employee_id
    WHERE n.status = 'ACTIVE'
    ORDER BY n.is_read ASC, n.days_remaining ASC, n.created_date DESC
    LIMIT 8
  `;

  return {
    allowed: true,
    items: rows.map((n) => ({
      id: n.id,
      entityType: n.entity_type,
      companyId: n.company_id,
      companyName: n.company_name,
      employeeId: n.employee_id,
      employeeName: n.employee_name,
      documentId: n.document_id,
      documentCategory: n.document_category,
      documentLabel: n.document_label,
      milestone: n.milestone,
      severity: n.severity,
      title: n.title,
      message: n.message,
      expiryDate: formatDateOnly(n.expiry_date),
      daysRemaining: Number(n.days_remaining),
      isRead: n.is_read,
      readAt: n.read_at ? new Date(n.read_at).toISOString() : null,
      readBy: n.read_by ?? null,
      status: n.status,
      created_date: new Date(n.created_date).toISOString(),
      updated_date: new Date(n.updated_date).toISOString(),
      created_by: n.created_by,
      latest_updated_by: n.latest_updated_by,
    })),
  };
}

export async function getDashboardOverview(admin: AuthenticatedAdmin) {
  const canViewCompanies = hasPerm(admin, "companies.view");
  const canViewEmployees = hasPerm(admin, "employees.view");
  const canViewWorks = hasPerm(admin, "works.view");
  const canViewNotifications = hasPerm(admin, "notifications.view");
  const cutoffDate = addDaysToDateOnly(getTodayDateInTimezone(), 30);

  interface DashboardOverviewRow {
    total_companies: number;
    total_employees: number;
    total_works: number;
    pending_works: number;
    completed_works: number;
    under_process_works: number;
    approved_works: number;
    rejected_works: number;
    returned_to_modify_works: number;
    active_alerts: number;
    recent_works: Array<{
      id: string;
      legacyClientId: string | null;
      companyId: string | null;
      customCompanyName: string | null;
      companyName: string;
      title: string | null;
      description: string;
      todoDate: string;
      completionStatus: "pending" | "complete";
      status: "under_process" | "returned_to_modify" | "rejected" | "approved";
      completedAt: string | null;
      completed_by: string | null;
      created_date: string;
      updated_date: string;
      created_by: string;
      latest_updated_by: string;
    }>;
    upcoming_expiries: Array<{
      id: string;
      entityType: "COMPANY" | "EMPLOYEE";
      companyId: string;
      companyName: string;
      employeeId: string | null;
      employeeName: string | null;
      documentCategory: string;
      expiryDate: string;
    }>;
    recent_notifications: Array<{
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

  const rows = await prisma.$queryRaw<DashboardOverviewRow[]>`
    SELECT
      (SELECT COUNT(*)::int FROM companies WHERE is_deleted = false) AS total_companies,
      (SELECT COUNT(*)::int FROM employees e INNER JOIN companies c ON c.id = e.company_id WHERE e.is_deleted = false AND c.is_deleted = false) AS total_employees,
      (SELECT COUNT(*)::int FROM works w LEFT JOIN companies c ON c.id = w.company_id WHERE w.is_deleted = false AND (w.company_id IS NULL OR c.is_deleted = false)) AS total_works,
      (SELECT COUNT(*)::int FROM works w LEFT JOIN companies c ON c.id = w.company_id WHERE w.is_deleted = false AND (w.company_id IS NULL OR c.is_deleted = false) AND w.completion_status = 'pending') AS pending_works,
      (SELECT COUNT(*)::int FROM works w LEFT JOIN companies c ON c.id = w.company_id WHERE w.is_deleted = false AND (w.company_id IS NULL OR c.is_deleted = false) AND w.completion_status = 'complete') AS completed_works,
      (SELECT COUNT(*)::int FROM works w LEFT JOIN companies c ON c.id = w.company_id WHERE w.is_deleted = false AND (w.company_id IS NULL OR c.is_deleted = false) AND w.status = 'under_process') AS under_process_works,
      (SELECT COUNT(*)::int FROM works w LEFT JOIN companies c ON c.id = w.company_id WHERE w.is_deleted = false AND (w.company_id IS NULL OR c.is_deleted = false) AND w.status = 'approved') AS approved_works,
      (SELECT COUNT(*)::int FROM works w LEFT JOIN companies c ON c.id = w.company_id WHERE w.is_deleted = false AND (w.company_id IS NULL OR c.is_deleted = false) AND w.status = 'rejected') AS rejected_works,
      (SELECT COUNT(*)::int FROM works w LEFT JOIN companies c ON c.id = w.company_id WHERE w.is_deleted = false AND (w.company_id IS NULL OR c.is_deleted = false) AND w.status = 'returned_to_modify') AS returned_to_modify_works,
      (SELECT COUNT(*)::int FROM notifications WHERE status = 'ACTIVE') AS active_alerts,
      CASE WHEN ${canViewWorks} THEN COALESCE((
        SELECT json_agg(rw) FROM (
          SELECT
            w.id,
            w.legacy_client_id AS "legacyClientId",
            w.company_id AS "companyId",
            w.custom_company_name AS "customCompanyName",
            COALESCE(c.name, w.custom_company_name, '') AS "companyName",
            w.title,
            w.description,
            to_char(w.todo_date, 'YYYY-MM-DD') AS "todoDate",
            w.completion_status::text AS "completionStatus",
            w.status::text AS status,
            CASE WHEN w.completed_at IS NOT NULL THEN to_char(w.completed_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ELSE NULL END AS "completedAt",
            w.completed_by,
            to_char(w.created_date, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_date,
            to_char(w.updated_date, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_date,
            w.created_by,
            w.latest_updated_by
          FROM works w
          LEFT JOIN companies c ON c.id = w.company_id
          WHERE w.is_deleted = false AND (w.company_id IS NULL OR c.is_deleted = false)
          ORDER BY w.created_date DESC
          LIMIT 8
        ) rw
      ), '[]'::json) ELSE '[]'::json END AS recent_works,
      CASE WHEN (${canViewCompanies} OR ${canViewEmployees}) THEN COALESCE((
        SELECT json_agg(ue) FROM (
          SELECT * FROM (
            SELECT
              'company-' || c.id || '-' || lf.cat AS id,
              'COMPANY' AS "entityType",
              c.id AS "companyId",
              c.name AS "companyName",
              NULL::uuid AS "employeeId",
              NULL::text AS "employeeName",
              lf.cat AS "documentCategory",
              to_char(lf.exp_date, 'YYYY-MM-DD') AS "expiryDate",
              lf.exp_date AS sort_date
            FROM companies c
            CROSS JOIN LATERAL (
              VALUES
                ('COMPANY_EXPIRY', c.expiry_date),
                ('TRADE_LICENCE', c.trade_licence_date),
                ('E_CHANNEL', c.e_channel_date),
                ('ESTABLISHMENT_CARD', c.establishment_card_date),
                ('TENANCY', c.tenancy_date)
            ) AS lf(cat, exp_date)
            WHERE ${canViewCompanies}
              AND c.is_deleted = false
              AND lf.exp_date IS NOT NULL
              AND lf.exp_date <= ${cutoffDate}
              AND NOT EXISTS (
                SELECT 1 FROM documents d
                WHERE d.company_id = c.id
                  AND d.entity_type = 'COMPANY'
                  AND d.is_deleted = false
                  AND d.expiry_date IS NOT NULL
                  AND d.category::text = lf.cat
              )
            UNION ALL
            SELECT
              'company-doc-' || d.id AS id,
              'COMPANY' AS "entityType",
              c.id AS "companyId",
              c.name AS "companyName",
              NULL::uuid AS "employeeId",
              NULL::text AS "employeeName",
              d.category::text AS "documentCategory",
              to_char(d.expiry_date, 'YYYY-MM-DD') AS "expiryDate",
              d.expiry_date AS sort_date
            FROM documents d
            INNER JOIN companies c ON c.id = d.company_id
            WHERE ${canViewCompanies}
              AND d.is_deleted = false
              AND d.entity_type = 'COMPANY'
              AND c.is_deleted = false
              AND d.expiry_date IS NOT NULL
              AND d.expiry_date <= ${cutoffDate}
            UNION ALL
            SELECT
              'emp-' || e.id || '-EXPIRY' AS id,
              'EMPLOYEE' AS "entityType",
              c.id AS "companyId",
              c.name AS "companyName",
              e.id AS "employeeId",
              e.name AS "employeeName",
              'EMPLOYEE_EXPIRY' AS "documentCategory",
              to_char(e.expiry_date, 'YYYY-MM-DD') AS "expiryDate",
              e.expiry_date AS sort_date
            FROM employees e
            INNER JOIN companies c ON c.id = e.company_id
            WHERE ${canViewEmployees}
              AND e.is_deleted = false
              AND c.is_deleted = false
              AND e.expiry_date IS NOT NULL
              AND e.expiry_date <= ${cutoffDate}
            UNION ALL
            SELECT
              'emp-doc-' || d.id AS id,
              'EMPLOYEE' AS "entityType",
              c.id AS "companyId",
              c.name AS "companyName",
              e.id AS "employeeId",
              e.name AS "employeeName",
              d.category::text AS "documentCategory",
              to_char(d.expiry_date, 'YYYY-MM-DD') AS "expiryDate",
              d.expiry_date AS sort_date
            FROM documents d
            INNER JOIN employees e ON e.id = d.employee_id
            INNER JOIN companies c ON c.id = e.company_id
            WHERE ${canViewEmployees}
              AND d.is_deleted = false
              AND d.entity_type = 'EMPLOYEE'
              AND e.is_deleted = false
              AND c.is_deleted = false
              AND d.expiry_date IS NOT NULL
              AND d.expiry_date <= ${cutoffDate}
          ) all_exp
          ORDER BY sort_date ASC
          LIMIT 12
        ) ue
      ), '[]'::json) ELSE '[]'::json END AS upcoming_expiries,
      CASE WHEN ${canViewNotifications} THEN COALESCE((
        SELECT json_agg(rn) FROM (
          SELECT
            n.id,
            n.entity_type::text AS "entityType",
            n.company_id AS "companyId",
            c.name AS "companyName",
            n.employee_id AS "employeeId",
            e.name AS "employeeName",
            n.document_id AS "documentId",
            n.document_category AS "documentCategory",
            n.document_label AS "documentLabel",
            n.milestone::text AS milestone,
            n.severity::text AS severity,
            n.title,
            n.message,
            to_char(n.expiry_date, 'YYYY-MM-DD') AS "expiryDate",
            n.days_remaining AS "daysRemaining",
            n.is_read AS "isRead",
            CASE WHEN n.read_at IS NOT NULL THEN to_char(n.read_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ELSE NULL END AS "readAt",
            n.read_by AS "readBy",
            n.status::text AS status,
            to_char(n.created_date, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_date,
            to_char(n.updated_date, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_date,
            n.created_by,
            n.latest_updated_by
          FROM notifications n
          LEFT JOIN companies c ON c.id = n.company_id
          LEFT JOIN employees e ON e.id = n.employee_id
          WHERE n.status = 'ACTIVE'
          ORDER BY n.is_read ASC, n.days_remaining ASC, n.created_date DESC
          LIMIT 8
        ) rn
      ), '[]'::json) ELSE '[]'::json END AS recent_notifications
  `;

  const row = rows[0];
  const rawExpiries = Array.isArray(row?.upcoming_expiries)
    ? row.upcoming_expiries
    : [];

  const upcomingItems: UpcomingExpiryItem[] = rawExpiries
    .map((item) => {
      const parsedDate = new Date(`${item.expiryDate}T00:00:00.000Z`);
      return {
        id: item.id,
        entityType: item.entityType,
        companyId: item.companyId,
        companyName: item.companyName,
        employeeId: item.employeeId,
        employeeName: item.employeeName,
        documentLabel:
          item.documentCategory === "COMPANY_EXPIRY"
            ? "Company Registration"
            : item.documentCategory === "EMPLOYEE_EXPIRY"
              ? "Employment / ID"
              : getDocumentCategoryLabel(item.documentCategory),
        expiryDate: item.expiryDate,
        daysRemaining: getDaysRemainingInTimezone(parsedDate),
      };
    })
    .sort((a, b) => a.daysRemaining - b.daysRemaining);

  return {
    summary: {
      visibility: {
        companies: canViewCompanies,
        employees: canViewEmployees,
        works: canViewWorks,
        notifications: canViewNotifications,
      },
      counts: {
        totalCompanies: canViewCompanies
          ? Number(row?.total_companies ?? 0)
          : null,
        totalEmployees: canViewEmployees
          ? Number(row?.total_employees ?? 0)
          : null,
        totalWorks: canViewWorks ? Number(row?.total_works ?? 0) : null,
        pendingWorks: canViewWorks ? Number(row?.pending_works ?? 0) : null,
        completedWorks: canViewWorks
          ? Number(row?.completed_works ?? 0)
          : null,
        underProcessWorks: canViewWorks
          ? Number(row?.under_process_works ?? 0)
          : null,
        approvedWorks: canViewWorks ? Number(row?.approved_works ?? 0) : null,
        rejectedWorks: canViewWorks ? Number(row?.rejected_works ?? 0) : null,
        returnedToModifyWorks: canViewWorks
          ? Number(row?.returned_to_modify_works ?? 0)
          : null,
        activeAlerts: canViewNotifications
          ? Number(row?.active_alerts ?? 0)
          : null,
      },
    },
    recentWorks: {
      allowed: canViewWorks,
      items: Array.isArray(row?.recent_works) ? row.recent_works : [],
    },
    upcomingExpiries: {
      allowed: canViewCompanies || canViewEmployees,
      items: upcomingItems,
    },
    recentNotifications: {
      allowed: canViewNotifications,
      items: Array.isArray(row?.recent_notifications)
        ? row.recent_notifications
        : [],
    },
  };
}
