import { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "../config/prisma";

type DbClient = PrismaClient | Prisma.TransactionClient;

export interface AuditEntryInput {
  adminId?: string | null;
  adminEmail: string;
  action: string;
  entityType: string;
  entityId: string;
  oldValues?: Record<string, unknown> | null;
  newValues?: Record<string, unknown> | null;
  ipAddress?: string | null;
}

const SENSITIVE_KEYS = new Set([
  "password",
  "passwordHash",
  "password_hash",
  "token",
  "refreshToken",
  "accessToken",
  "secret",
]);

function sanitizeAuditValue(
  obj: Record<string, unknown> | null | undefined
): Prisma.InputJsonValue | undefined {
  if (!obj) return undefined;
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (SENSITIVE_KEYS.has(key)) continue;
    cleaned[key] = value;
  }
  return cleaned as Prisma.InputJsonValue;
}

export async function recordAuditLog(
  entry: AuditEntryInput,
  db: DbClient = prisma
): Promise<void> {
  await db.auditLog.create({
    data: {
      adminId: entry.adminId ?? null,
      adminEmail: entry.adminEmail,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      oldValues: sanitizeAuditValue(entry.oldValues),
      newValues: sanitizeAuditValue(entry.newValues),
      ipAddress: entry.ipAddress ?? null,
      createdBy: entry.adminEmail,
      latestUpdatedBy: entry.adminEmail,
    },
  });
}
