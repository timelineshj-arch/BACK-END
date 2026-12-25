import { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma";
import { formatDateOnly } from "../utils/date";
import { NotFoundError } from "../utils/errors";
import { serializeNotification } from "../utils/serializers";

export async function listNotifications(params: {
  entityType: "all" | "COMPANY" | "EMPLOYEE";
  milestone:
    | "all"
    | "DAYS_30"
    | "DAYS_7"
    | "DAY_1"
    | "EXPIRY_DAY"
    | "EXPIRED";
  readState: "all" | "unread" | "read";
  search?: string;
  page: number;
  limit: number;
}) {
  const sqlFilters: Prisma.Sql[] = [Prisma.sql`n.status = 'ACTIVE'`];

  if (params.entityType !== "all") {
    sqlFilters.push(Prisma.sql`n.entity_type::text = ${params.entityType}`);
  }
  if (params.milestone !== "all") {
    sqlFilters.push(Prisma.sql`n.milestone::text = ${params.milestone}`);
  }
  if (params.readState === "unread") {
    sqlFilters.push(Prisma.sql`n.is_read = false`);
  } else if (params.readState === "read") {
    sqlFilters.push(Prisma.sql`n.is_read = true`);
  }

  if (params.search?.trim()) {
    const qPattern = `%${params.search.trim()}%`;
    sqlFilters.push(
      Prisma.sql`(n.title ILIKE ${qPattern} OR n.message ILIKE ${qPattern} OR n.document_label ILIKE ${qPattern} OR COALESCE(c.name, '') ILIKE ${qPattern} OR COALESCE(e.name, '') ILIKE ${qPattern})`
    );
  }

  const whereSql = Prisma.join(sqlFilters, " AND ");
  const skip = (params.page - 1) * params.limit;

  interface NotifListRow {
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
    total_count: number;
  }

  const rows = await prisma.$queryRaw<NotifListRow[]>`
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
      n.latest_updated_by,
      COUNT(*) OVER()::int AS total_count
    FROM notifications n
    LEFT JOIN companies c ON c.id = n.company_id
    LEFT JOIN employees e ON e.id = n.employee_id
    WHERE ${whereSql}
    ORDER BY n.is_read ASC, n.days_remaining ASC, n.created_date DESC
    LIMIT ${params.limit}
    OFFSET ${skip}
  `;

  const total = Number(rows[0]?.total_count ?? 0);

  return {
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
    meta: {
      page: params.page,
      limit: params.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / params.limit)),
    },
  };
}

interface NotificationSummaryRow {
  total_alerts: number;
  unread_count: number;
  critical_alerts: number;
  upcoming_expiries: number;
  expired_documents: number;
}

export async function getNotificationsSummary() {
  const rows = await prisma.$queryRaw<NotificationSummaryRow[]>`
    SELECT
      COUNT(*)::int AS total_alerts,
      COUNT(*) FILTER (WHERE is_read = false)::int AS unread_count,
      COUNT(*) FILTER (WHERE milestone IN ('DAY_1', 'EXPIRY_DAY', 'EXPIRED'))::int AS critical_alerts,
      COUNT(*) FILTER (WHERE milestone IN ('DAYS_30', 'DAYS_7', 'DAY_1', 'EXPIRY_DAY'))::int AS upcoming_expiries,
      COUNT(*) FILTER (WHERE milestone = 'EXPIRED')::int AS expired_documents
    FROM notifications
    WHERE status = 'ACTIVE'
  `;

  const row = rows[0];
  return {
    totalAlerts: Number(row?.total_alerts ?? 0),
    unreadCount: Number(row?.unread_count ?? 0),
    criticalAlerts: Number(row?.critical_alerts ?? 0),
    upcomingExpiries: Number(row?.upcoming_expiries ?? 0),
    expiredDocuments: Number(row?.expired_documents ?? 0),
  };
}

export async function getNotificationById(id: string) {
  const item = await prisma.notification.findUnique({
    where: { id },
    include: {
      company: { select: { id: true, name: true } },
      employee: { select: { id: true, name: true, companyId: true } },
    },
  });
  if (!item) {
    throw new NotFoundError("Notification not found");
  }
  return serializeNotification(item);
}

export async function markNotificationRead(
  actor: { email: string },
  id: string
) {
  const existing = await prisma.notification.findUnique({ where: { id } });
  if (!existing) {
    throw new NotFoundError("Notification not found");
  }

  const updated = await prisma.notification.update({
    where: { id },
    data: {
      isRead: true,
      readAt: existing.readAt ?? new Date(),
      readBy: existing.readBy ?? actor.email,
      latestUpdatedBy: actor.email,
    },
    include: {
      company: { select: { id: true, name: true } },
      employee: { select: { id: true, name: true, companyId: true } },
    },
  });

  return serializeNotification(updated);
}

export async function markAllNotificationsRead(actor: { email: string }) {
  const now = new Date();
  const result = await prisma.notification.updateMany({
    where: { status: "ACTIVE", isRead: false },
    data: {
      isRead: true,
      readAt: now,
      readBy: actor.email,
      latestUpdatedBy: actor.email,
    },
  });
  return { updatedCount: result.count };
}
