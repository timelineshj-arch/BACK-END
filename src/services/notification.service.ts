import { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma";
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
  const where: Prisma.NotificationWhereInput = { status: "ACTIVE" };

  if (params.entityType !== "all") {
    where.entityType = params.entityType;
  }
  if (params.milestone !== "all") {
    where.milestone = params.milestone;
  }
  if (params.readState === "unread") {
    where.isRead = false;
  } else if (params.readState === "read") {
    where.isRead = true;
  }

  if (params.search?.trim()) {
    const q = params.search.trim();
    where.OR = [
      { title: { contains: q, mode: "insensitive" } },
      { message: { contains: q, mode: "insensitive" } },
      { documentLabel: { contains: q, mode: "insensitive" } },
      { company: { name: { contains: q, mode: "insensitive" } } },
      { employee: { name: { contains: q, mode: "insensitive" } } },
    ];
  }

  const skip = (params.page - 1) * params.limit;
  const [total, items] = await Promise.all([
    prisma.notification.count({ where }),
    prisma.notification.findMany({
      where,
      include: {
        company: { select: { id: true, name: true } },
        employee: { select: { id: true, name: true, companyId: true } },
      },
      orderBy: [
        { isRead: "asc" },
        { daysRemaining: "asc" },
        { createdDate: "desc" },
      ],
      skip,
      take: params.limit,
    }),
  ]);

  return {
    items: items.map(serializeNotification),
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
