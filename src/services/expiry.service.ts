import {
  NotificationEntityType,
  NotificationMilestone,
  NotificationSeverity,
} from "@prisma/client";
import { prisma } from "../config/prisma";
import { formatDateOnly, getDaysRemainingInTimezone } from "../utils/date";

interface ExpiryTarget {
  entityType: NotificationEntityType;
  companyId: string;
  employeeId: string | null;
  documentId: string | null;
  entityName: string;
  companyName: string;
  documentCategory: string;
  documentLabel: string;
  expiryDate: Date;
}

const DOCUMENT_CATEGORY_LABELS: Record<string, string> = {
  COMPANY_EXPIRY: "Company Registration",
  TRADE_LICENCE: "Trade Licence",
  E_CHANNEL: "E-Channel",
  ESTABLISHMENT_CARD: "Establishment Card",
  TENANCY: "Tenancy",
  EMIRATES_ID_COPY: "Emirates ID Copy",
  PASSPORT_COPY: "Passport Copy",
  EMPLOYEE_EXPIRY: "Employment / ID",
  LABOUR_CARD: "Labour Card",
  EMIRATES_ID: "Emirates ID",
  PASSPORT: "Passport",
  RESIDENCY: "Residency",
  PHOTO: "Photo",
  CONTRACT: "Contract",
  OTHER: "Document",
};

export function getDocumentCategoryLabel(category: string): string {
  return DOCUMENT_CATEGORY_LABELS[category] ?? category;
}

export function classifyExpiryMilestone(daysRemaining: number): {
  milestone: NotificationMilestone;
  severity: NotificationSeverity;
} | null {
  if (daysRemaining < 0) {
    return { milestone: "EXPIRED", severity: "EXPIRED" };
  }
  if (daysRemaining === 0) {
    return { milestone: "EXPIRY_DAY", severity: "CRITICAL" };
  }
  if (daysRemaining === 1) {
    return { milestone: "DAY_1", severity: "WARNING" };
  }
  if (daysRemaining <= 7) {
    return { milestone: "DAYS_7", severity: "WARNING" };
  }
  if (daysRemaining <= 30) {
    return { milestone: "DAYS_30", severity: "INFO" };
  }
  return null;
}

function buildNotificationCopy(
  target: ExpiryTarget,
  milestone: NotificationMilestone,
  daysRemaining: number
): { title: string; message: string } {
  const subject =
    target.entityType === "EMPLOYEE"
      ? `${target.entityName} (${target.companyName})`
      : target.companyName;
  const expiryStr = formatDateOnly(target.expiryDate) ?? "";

  switch (milestone) {
    case "EXPIRED": {
      const overdueDays = Math.abs(daysRemaining);
      return {
        title: `${target.documentLabel} expired`,
        message: `${target.documentLabel} for ${subject} expired on ${expiryStr} (${overdueDays} ${overdueDays === 1 ? "day" : "days"} ago).`,
      };
    }
    case "EXPIRY_DAY":
      return {
        title: `${target.documentLabel} expires today`,
        message: `${target.documentLabel} for ${subject} expires today (${expiryStr}).`,
      };
    case "DAY_1":
      return {
        title: `${target.documentLabel} expiring tomorrow`,
        message: `${target.documentLabel} for ${subject} expires tomorrow (${expiryStr}).`,
      };
    case "DAYS_7":
      return {
        title: `${target.documentLabel} expiring in ${daysRemaining} days`,
        message: `${target.documentLabel} for ${subject} expires on ${expiryStr} (${daysRemaining} days remaining).`,
      };
    case "DAYS_30":
      return {
        title: `${target.documentLabel} expiring in ${daysRemaining} days`,
        message: `${target.documentLabel} for ${subject} expires on ${expiryStr} (${daysRemaining} days remaining).`,
      };
  }
}

export async function markObsoleteNotificationsForTarget(params: {
  entityType: NotificationEntityType;
  companyId?: string | null;
  employeeId?: string | null;
  documentCategory: string;
  currentExpiryDate?: Date | null;
  actorEmail: string;
}): Promise<void> {
  const whereClause =
    params.entityType === "COMPANY"
      ? {
          entityType: "COMPANY" as const,
          companyId: params.companyId ?? undefined,
          documentCategory: params.documentCategory,
          status: "ACTIVE" as const,
        }
      : {
          entityType: "EMPLOYEE" as const,
          employeeId: params.employeeId ?? undefined,
          documentCategory: params.documentCategory,
          status: "ACTIVE" as const,
        };

  const activeAlerts = await prisma.notification.findMany({
    where: whereClause,
    select: { id: true, expiryDate: true },
  });

  const currentExpiryStr = formatDateOnly(params.currentExpiryDate);
  const toObsolete = activeAlerts
    .filter((alert) => {
      if (!currentExpiryStr) return true;
      return formatDateOnly(alert.expiryDate) !== currentExpiryStr;
    })
    .map((a) => a.id);

  if (toObsolete.length > 0) {
    await prisma.notification.updateMany({
      where: { id: { in: toObsolete } },
      data: {
        status: "OBSOLETE",
        latestUpdatedBy: params.actorEmail,
      },
    });
  }
}

/**
 * Evaluates all active companies, employees, and documents in batched queries
 * to generate/refresh expiry notifications without N+1 roundtrips or duplicates.
 */
export async function runExpiryCheck(
  actorEmail = "system:expiry-cron",
  scope?: { companyId?: string; employeeId?: string }
): Promise<{ checkedTargets: number; created: number; updated: number }> {
  const [companies, employees, documents, existingNotifications] =
    await Promise.all([
      scope?.employeeId
        ? Promise.resolve([])
        : prisma.company.findMany({
            where: {
              isDeleted: false,
              ...(scope?.companyId ? { id: scope.companyId } : {}),
            },
            select: {
              id: true,
              name: true,
              expiryDate: true,
              tradeLicenceDate: true,
              eChannelDate: true,
              establishmentCardDate: true,
              tenancyDate: true,
            },
          }),
      prisma.employee.findMany({
        where: {
          isDeleted: false,
          company: { isDeleted: false },
          ...(scope?.companyId ? { companyId: scope.companyId } : {}),
          ...(scope?.employeeId ? { id: scope.employeeId } : {}),
        },
        select: {
          id: true,
          name: true,
          companyId: true,
          expiryDate: true,
          company: { select: { name: true } },
        },
      }),
      prisma.document.findMany({
        where: {
          isDeleted: false,
          expiryDate: { not: null },
          ...(scope?.companyId ? { companyId: scope.companyId } : {}),
          ...(scope?.employeeId ? { employeeId: scope.employeeId } : {}),
        },
        include: {
          company: { select: { id: true, name: true, isDeleted: true } },
          employee: {
            select: {
              id: true,
              name: true,
              companyId: true,
              isDeleted: true,
              company: { select: { name: true, isDeleted: true } },
            },
          },
        },
      }),
      prisma.notification.findMany({
        where: {
          ...(scope?.companyId ? { companyId: scope.companyId } : {}),
          ...(scope?.employeeId ? { employeeId: scope.employeeId } : {}),
        },
        select: {
          id: true,
          dedupKey: true,
          entityType: true,
          companyId: true,
          employeeId: true,
          documentId: true,
          documentCategory: true,
          expiryDate: true,
          daysRemaining: true,
          title: true,
          message: true,
          status: true,
        },
      }),
    ]);

  const targets: ExpiryTarget[] = [];
  const validTargetExpiryMap = new Map<string, string>();
  const companyDocCategoryKeys = new Set(
    documents
      .filter((d) => d.entityType === "COMPANY" && d.companyId)
      .map((d) => `${d.companyId}:${d.category}`)
  );

  for (const company of companies) {
    const dateFields: Array<{ category: string; date: Date | null }> = [
      { category: "COMPANY_EXPIRY", date: company.expiryDate },
      { category: "TRADE_LICENCE", date: company.tradeLicenceDate },
      { category: "E_CHANNEL", date: company.eChannelDate },
      { category: "ESTABLISHMENT_CARD", date: company.establishmentCardDate },
      { category: "TENANCY", date: company.tenancyDate },
    ];

    for (const field of dateFields) {
      if (companyDocCategoryKeys.has(`${company.id}:${field.category}`)) {
        continue;
      }
      const slotKey = `COMPANY:${company.id}:${field.category}`;
      if (field.date) {
        validTargetExpiryMap.set(slotKey, formatDateOnly(field.date)!);
        targets.push({
          entityType: "COMPANY",
          companyId: company.id,
          employeeId: null,
          documentId: null,
          entityName: company.name,
          companyName: company.name,
          documentCategory: field.category,
          documentLabel: getDocumentCategoryLabel(field.category),
          expiryDate: field.date,
        });
      }
    }
  }

  for (const emp of employees) {
    const slotKey = `EMPLOYEE:${emp.id}:EMPLOYEE_EXPIRY`;
    if (emp.expiryDate) {
      validTargetExpiryMap.set(slotKey, formatDateOnly(emp.expiryDate)!);
      targets.push({
        entityType: "EMPLOYEE",
        companyId: emp.companyId,
        employeeId: emp.id,
        documentId: null,
        entityName: emp.name,
        companyName: emp.company.name,
        documentCategory: "EMPLOYEE_EXPIRY",
        documentLabel: getDocumentCategoryLabel("EMPLOYEE_EXPIRY"),
        expiryDate: emp.expiryDate,
      });
    }
  }

  for (const doc of documents) {
    if (!doc.expiryDate) continue;

    if (doc.entityType === "COMPANY" && doc.company && !doc.company.isDeleted) {
      const slotKey = `COMPANY:${doc.company.id}:${doc.category}`;
      validTargetExpiryMap.set(slotKey, formatDateOnly(doc.expiryDate)!);
      targets.push({
        entityType: "COMPANY",
        companyId: doc.company.id,
        employeeId: null,
        documentId: doc.id,
        entityName: doc.company.name,
        companyName: doc.company.name,
        documentCategory: doc.category,
        documentLabel: getDocumentCategoryLabel(doc.category),
        expiryDate: doc.expiryDate,
      });
    } else if (
      doc.entityType === "EMPLOYEE" &&
      doc.employee &&
      !doc.employee.isDeleted &&
      !doc.employee.company.isDeleted
    ) {
      const slotKey = `EMPLOYEE:${doc.employee.id}:${doc.category}`;
      validTargetExpiryMap.set(slotKey, formatDateOnly(doc.expiryDate)!);
      targets.push({
        entityType: "EMPLOYEE",
        companyId: doc.employee.companyId,
        employeeId: doc.employee.id,
        documentId: doc.id,
        entityName: doc.employee.name,
        companyName: doc.employee.company.name,
        documentCategory: doc.category,
        documentLabel: getDocumentCategoryLabel(doc.category),
        expiryDate: doc.expiryDate,
      });
    }
  }

  const byDedupKey = new Map(existingNotifications.map((n) => [n.dedupKey, n]));
  const desiredActiveKeys = new Set<string>();
  const toCreate: Array<{
    dedupKey: string;
    entityType: NotificationEntityType;
    companyId: string;
    employeeId: string | null;
    documentId: string | null;
    documentCategory: string;
    documentLabel: string;
    milestone: NotificationMilestone;
    severity: NotificationSeverity;
    title: string;
    message: string;
    expiryDate: Date;
    daysRemaining: number;
    status: "ACTIVE";
    createdBy: string;
    latestUpdatedBy: string;
  }> = [];

  const toUpdate: Array<{
    id: string;
    daysRemaining: number;
    title: string;
    message: string;
    documentId: string | null;
  }> = [];

  for (const target of targets) {
    const daysRemaining = getDaysRemainingInTimezone(target.expiryDate);
    const classified = classifyExpiryMilestone(daysRemaining);
    if (!classified) continue;

    const expiryStr = formatDateOnly(target.expiryDate)!;
    const targetId =
      target.entityType === "EMPLOYEE" ? target.employeeId! : target.companyId;
    const dedupKey = `${target.entityType}:${targetId}:${target.documentCategory}:${expiryStr}:${classified.milestone}`;
    desiredActiveKeys.add(dedupKey);

    const { title, message } = buildNotificationCopy(
      target,
      classified.milestone,
      daysRemaining
    );

    const existing = byDedupKey.get(dedupKey);
    if (existing) {
      if (
        existing.daysRemaining !== daysRemaining ||
        existing.title !== title ||
        existing.message !== message ||
        existing.status !== "ACTIVE"
      ) {
        toUpdate.push({
          id: existing.id,
          daysRemaining,
          title,
          message,
          documentId: target.documentId ?? existing.documentId,
        });
      }
    } else if (!toCreate.some((item) => item.dedupKey === dedupKey)) {
      toCreate.push({
        dedupKey,
        entityType: target.entityType,
        companyId: target.companyId,
        employeeId: target.employeeId,
        documentId: target.documentId,
        documentCategory: target.documentCategory,
        documentLabel: target.documentLabel,
        milestone: classified.milestone,
        severity: classified.severity,
        title,
        message,
        expiryDate: target.expiryDate,
        daysRemaining,
        status: "ACTIVE",
        createdBy: actorEmail,
        latestUpdatedBy: actorEmail,
      });
    }
  }

  // Mark any ACTIVE notification not matching current active target/milestone as OBSOLETE
  const idsToObsolete: string[] = [];
  for (const existing of existingNotifications) {
    if (existing.status !== "ACTIVE") continue;
    if (!desiredActiveKeys.has(existing.dedupKey)) {
      idsToObsolete.push(existing.id);
    }
  }

  if (idsToObsolete.length > 0) {
    await prisma.notification.updateMany({
      where: { id: { in: idsToObsolete } },
      data: { status: "OBSOLETE", latestUpdatedBy: actorEmail },
    });
  }

  if (toCreate.length > 0) {
    await prisma.notification.createMany({
      data: toCreate,
      skipDuplicates: true,
    });
  }

  if (toUpdate.length > 0) {
    await Promise.all(
      toUpdate.map((u) =>
        prisma.notification.update({
          where: { id: u.id },
          data: {
            daysRemaining: u.daysRemaining,
            title: u.title,
            message: u.message,
            status: "ACTIVE",
            documentId: u.documentId,
            latestUpdatedBy: actorEmail,
          },
        })
      )
    );
  }

  return {
    checkedTargets: targets.length,
    created: toCreate.length,
    updated: toUpdate.length,
  };
}

export function scheduleBackgroundExpirySync(
  actorEmail: string,
  scope?: { companyId?: string; employeeId?: string }
): void {
  setImmediate(() => {
    void runExpiryCheck(actorEmail, scope).catch((err) => {
      console.error("[expiry] Background sync failed:", err);
    });
  });
}
