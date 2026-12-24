import { prisma } from "../config/prisma";
import { AuthenticatedAdmin, Permission } from "../types/permissions";
import { formatDateOnly, getDaysRemainingInTimezone } from "../utils/date";
import { serializeNotification, serializeWork } from "../utils/serializers";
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
      (SELECT COUNT(*)::int FROM works w INNER JOIN companies c ON c.id = w.company_id WHERE w.is_deleted = false AND c.is_deleted = false) AS total_works,
      (SELECT COUNT(*)::int FROM works w INNER JOIN companies c ON c.id = w.company_id WHERE w.is_deleted = false AND c.is_deleted = false AND w.completion_status = 'pending') AS pending_works,
      (SELECT COUNT(*)::int FROM works w INNER JOIN companies c ON c.id = w.company_id WHERE w.is_deleted = false AND c.is_deleted = false AND w.completion_status = 'complete') AS completed_works,
      (SELECT COUNT(*)::int FROM works w INNER JOIN companies c ON c.id = w.company_id WHERE w.is_deleted = false AND c.is_deleted = false AND w.status = 'under_process') AS under_process_works,
      (SELECT COUNT(*)::int FROM works w INNER JOIN companies c ON c.id = w.company_id WHERE w.is_deleted = false AND c.is_deleted = false AND w.status = 'approved') AS approved_works,
      (SELECT COUNT(*)::int FROM works w INNER JOIN companies c ON c.id = w.company_id WHERE w.is_deleted = false AND c.is_deleted = false AND w.status = 'rejected') AS rejected_works,
      (SELECT COUNT(*)::int FROM works w INNER JOIN companies c ON c.id = w.company_id WHERE w.is_deleted = false AND c.is_deleted = false AND w.status = 'returned_to_modify') AS returned_to_modify_works,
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

  const works = await prisma.work.findMany({
    where: { isDeleted: false, company: { isDeleted: false } },
    include: { company: { select: { id: true, name: true } } },
    orderBy: [{ createdDate: "desc" }],
    take: 8,
  });

  return { allowed: true, items: works.map(serializeWork) };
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

  const items: UpcomingExpiryItem[] = [];

  const [companies, employees] = await Promise.all([
    canViewCompanies
      ? prisma.company.findMany({
          where: { isDeleted: false },
          select: {
            id: true,
            name: true,
            expiryDate: true,
            tradeLicenceDate: true,
            eChannelDate: true,
            establishmentCardDate: true,
            tenancyDate: true,
            documents: {
              where: {
                isDeleted: false,
                entityType: "COMPANY",
                expiryDate: { not: null },
              },
              select: { id: true, category: true, expiryDate: true },
            },
          },
        })
      : Promise.resolve([]),
    canViewEmployees
      ? prisma.employee.findMany({
          where: { isDeleted: false, company: { isDeleted: false } },
          select: {
            id: true,
            name: true,
            companyId: true,
            expiryDate: true,
            company: { select: { name: true } },
            documents: {
              where: {
                isDeleted: false,
                entityType: "EMPLOYEE",
                expiryDate: { not: null },
              },
              select: { id: true, category: true, expiryDate: true },
            },
          },
        })
      : Promise.resolve([]),
  ]);

  for (const c of companies) {
    const fields: Array<{ key: string; label: string; date: Date | null }> = [
      {
        key: "COMPANY_EXPIRY",
        label: "Company Registration",
        date: c.expiryDate,
      },
      {
        key: "TRADE_LICENCE",
        label: "Trade Licence",
        date: c.tradeLicenceDate,
      },
      { key: "E_CHANNEL", label: "E-Channel", date: c.eChannelDate },
      {
        key: "ESTABLISHMENT_CARD",
        label: "Establishment Card",
        date: c.establishmentCardDate,
      },
      { key: "TENANCY", label: "Tenancy", date: c.tenancyDate },
    ];

    for (const f of fields) {
      if (!f.date) continue;
      const days = getDaysRemainingInTimezone(f.date);
      if (days <= 30) {
        items.push({
          id: `company-${c.id}-${f.key}`,
          entityType: "COMPANY",
          companyId: c.id,
          companyName: c.name,
          employeeId: null,
          employeeName: null,
          documentLabel: f.label,
          expiryDate: formatDateOnly(f.date)!,
          daysRemaining: days,
        });
      }
    }

    for (const doc of c.documents) {
      if (!doc.expiryDate) continue;
      const days = getDaysRemainingInTimezone(doc.expiryDate);
      if (days <= 30) {
        items.push({
          id: `company-doc-${doc.id}`,
          entityType: "COMPANY",
          companyId: c.id,
          companyName: c.name,
          employeeId: null,
          employeeName: null,
          documentLabel: getDocumentCategoryLabel(doc.category),
          expiryDate: formatDateOnly(doc.expiryDate)!,
          daysRemaining: days,
        });
      }
    }
  }

  for (const e of employees) {
    if (e.expiryDate) {
      const days = getDaysRemainingInTimezone(e.expiryDate);
      if (days <= 30) {
        items.push({
          id: `emp-${e.id}-EXPIRY`,
          entityType: "EMPLOYEE",
          companyId: e.companyId,
          companyName: e.company.name,
          employeeId: e.id,
          employeeName: e.name,
          documentLabel: "Employment / ID",
          expiryDate: formatDateOnly(e.expiryDate)!,
          daysRemaining: days,
        });
      }
    }

    for (const doc of e.documents) {
      if (!doc.expiryDate) continue;
      const days = getDaysRemainingInTimezone(doc.expiryDate);
      if (days <= 30) {
        items.push({
          id: `emp-doc-${doc.id}`,
          entityType: "EMPLOYEE",
          companyId: e.companyId,
          companyName: e.company.name,
          employeeId: e.id,
          employeeName: e.name,
          documentLabel: getDocumentCategoryLabel(doc.category),
          expiryDate: formatDateOnly(doc.expiryDate)!,
          daysRemaining: days,
        });
      }
    }
  }

  items.sort((a, b) => a.daysRemaining - b.daysRemaining);
  return { allowed: true, items: items.slice(0, 12) };
}

export async function getDashboardRecentNotifications(
  admin: AuthenticatedAdmin
) {
  if (!hasPerm(admin, "notifications.view")) {
    return { allowed: false, items: [] };
  }

  const notifications = await prisma.notification.findMany({
    where: { status: "ACTIVE" },
    include: {
      company: { select: { id: true, name: true } },
      employee: { select: { id: true, name: true, companyId: true } },
    },
    orderBy: [
      { isRead: "asc" },
      { daysRemaining: "asc" },
      { createdDate: "desc" },
    ],
    take: 8,
  });

  return { allowed: true, items: notifications.map(serializeNotification) };
}

export async function getDashboardOverview(admin: AuthenticatedAdmin) {
  const [summary, recentWorks, upcomingExpiries, recentNotifications] =
    await Promise.all([
      getDashboardSummary(admin),
      getDashboardRecentWorks(admin),
      getDashboardUpcomingExpiries(admin),
      getDashboardRecentNotifications(admin),
    ]);

  return {
    summary,
    recentWorks,
    upcomingExpiries,
    recentNotifications,
  };
}
