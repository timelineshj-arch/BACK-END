import crypto from "crypto";
import bcrypt from "bcrypt";
import { prisma } from "../config/prisma";
import { env } from "../config/env";
import {
  BadRequestError,
  ConflictError,
  UnauthorizedError,
} from "../utils/errors";
import {
  hashToken,
  parseDurationMs,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from "../utils/jwt";
import { recordAuditLog } from "../utils/audit";
import { serializeAdmin } from "../utils/serializers";
import { invalidateAdminCache, setCachedAdmin } from "../utils/adminCache";
import {
  findAdminWithPermissionsByEmail,
  findAdminWithPermissionsById,
  serializeCachedAdminRecord,
} from "../utils/adminLookup";

const BCRYPT_ROUNDS = 12;

export interface SessionTokens {
  accessToken: string;
  refreshToken: string;
  csrfToken: string;
  refreshMaxAgeMs: number;
  accessMaxAgeMs: number;
}

async function issueSessionTokens(
  admin: { id: string; email: string; role: "SUPER_ADMIN" | "NORMAL_ADMIN" },
  meta: { userAgent?: string; ipAddress?: string },
  options?: { auditLogin?: boolean }
): Promise<SessionTokens> {
  const jti = crypto.randomUUID();
  const accessToken = signAccessToken({
    sub: admin.id,
    email: admin.email,
    role: admin.role,
  });
  const refreshToken = signRefreshToken(admin.id, jti);
  const csrfToken = crypto.randomBytes(24).toString("hex");
  const refreshMaxAgeMs = parseDurationMs(env.JWT_REFRESH_EXPIRES_IN);
  const accessMaxAgeMs = parseDurationMs(env.JWT_ACCESS_EXPIRES_IN);

  const ops: Promise<unknown>[] = [
    prisma.refreshToken.create({
      data: {
        adminId: admin.id,
        tokenHash: hashToken(refreshToken),
        expiresAt: new Date(Date.now() + refreshMaxAgeMs),
        userAgent: meta.userAgent ?? null,
        ipAddress: meta.ipAddress ?? null,
        createdBy: admin.email,
        latestUpdatedBy: admin.email,
      },
    }),
  ];

  if (options?.auditLogin) {
    ops.push(
      recordAuditLog({
        adminId: admin.id,
        adminEmail: admin.email,
        action: "ADMIN_LOGIN",
        entityType: "Admin",
        entityId: admin.id,
        ipAddress: meta.ipAddress,
      })
    );
  }

  await Promise.all(ops);

  return {
    accessToken,
    refreshToken,
    csrfToken,
    refreshMaxAgeMs,
    accessMaxAgeMs,
  };
}

export async function loginAdmin(
  emailInput: string,
  password: string,
  meta: { userAgent?: string; ipAddress?: string }
) {
  const email = emailInput.trim().toLowerCase();
  const found = await findAdminWithPermissionsByEmail(email);

  if (!found) {
    throw new UnauthorizedError("Invalid email or password");
  }

  const admin = found.record;

  if (!admin.isActive) {
    throw new UnauthorizedError(
      "Your account has been deactivated. Contact a Super Admin."
    );
  }

  const passwordValid = await bcrypt.compare(password, found.passwordHash);
  if (!passwordValid) {
    throw new UnauthorizedError("Invalid email or password");
  }

  setCachedAdmin(admin);
  const tokens = await issueSessionTokens(admin, meta, { auditLogin: true });

  return {
    admin: serializeCachedAdminRecord(admin),
    tokens,
  };
}

export async function refreshSession(
  rawRefreshToken: string | undefined,
  meta: { userAgent?: string; ipAddress?: string }
) {
  if (!rawRefreshToken) {
    throw new UnauthorizedError("Refresh token missing");
  }

  let decoded;
  try {
    decoded = verifyRefreshToken(rawRefreshToken);
  } catch {
    throw new UnauthorizedError("Invalid or expired refresh token");
  }

  const tokenHash = hashToken(rawRefreshToken);
  const stored = await prisma.refreshToken.findUnique({
    where: { tokenHash },
    include: {
      admin: {
        include: { permissions: true },
      },
    },
  });

  if (
    !stored ||
    stored.revokedAt !== null ||
    stored.expiresAt.getTime() <= Date.now()
  ) {
    throw new UnauthorizedError("Session expired. Please log in again.");
  }

  if (!stored.admin || !stored.admin.isActive || stored.admin.id !== decoded.sub) {
    throw new UnauthorizedError("Account is inactive or invalid");
  }

  // Rotate refresh token: revoke old token first
  await prisma.refreshToken.update({
    where: { id: stored.id },
    data: {
      revokedAt: new Date(),
      latestUpdatedBy: stored.admin.email,
    },
  });

  const found = await findAdminWithPermissionsById(stored.admin.id);
  if (!found || !found.record.isActive) {
    throw new UnauthorizedError("Account is inactive or invalid");
  }
  setCachedAdmin(found.record);

  const tokens = await issueSessionTokens(found.record, meta);

  return {
    admin: serializeCachedAdminRecord(found.record),
    tokens,
  };
}

export async function logoutAdmin(
  rawRefreshToken: string | undefined,
  actor: { id: string; email: string } | undefined,
  ipAddress?: string
): Promise<void> {
  if (rawRefreshToken) {
    const tokenHash = hashToken(rawRefreshToken);
    await prisma.refreshToken.updateMany({
      where: { tokenHash, revokedAt: null },
      data: {
        revokedAt: new Date(),
        latestUpdatedBy: actor?.email ?? "system",
      },
    });
  }

  if (actor) {
    await recordAuditLog({
      adminId: actor.id,
      adminEmail: actor.email,
      action: "ADMIN_LOGOUT",
      entityType: "Admin",
      entityId: actor.id,
      ipAddress,
    });
  }
}

export async function getCurrentAdmin(adminId: string) {
  const found = await findAdminWithPermissionsById(adminId);
  if (!found || !found.record.isActive) {
    throw new UnauthorizedError("Session is no longer valid");
  }
  setCachedAdmin(found.record);
  return serializeCachedAdminRecord(found.record);
}

export async function updateOwnProfile(
  adminId: string,
  actorEmail: string,
  data: { name: string; email: string },
  ipAddress?: string
) {
  const normalizedEmail = data.email.trim().toLowerCase();

  const existing = await prisma.admin.findUnique({
    where: { id: adminId },
    include: { permissions: true },
  });
  if (!existing) {
    throw new UnauthorizedError("Admin account not found");
  }

  if (normalizedEmail !== existing.email) {
    const conflict = await prisma.admin.findUnique({
      where: { email: normalizedEmail },
    });
    if (conflict) {
      throw new ConflictError("An admin with this email already exists");
    }
  }

  const updated = await prisma.$transaction(async (tx) => {
    const result = await tx.admin.update({
      where: { id: adminId },
      data: {
        name: data.name.trim(),
        email: normalizedEmail,
        latestUpdatedBy: actorEmail,
      },
      include: { permissions: true },
    });

    await recordAuditLog(
      {
        adminId,
        adminEmail: normalizedEmail,
        action: "ADMIN_PROFILE_UPDATED",
        entityType: "Admin",
        entityId: adminId,
        oldValues: { name: existing.name, email: existing.email },
        newValues: { name: result.name, email: result.email },
        ipAddress,
      },
      tx
    );

    return result;
  });

  invalidateAdminCache(adminId);
  return serializeAdmin(updated);
}

export async function changeOwnPassword(
  adminId: string,
  actorEmail: string,
  currentPassword: string,
  newPassword: string,
  ipAddress?: string
): Promise<void> {
  const admin = await prisma.admin.findUnique({ where: { id: adminId } });
  if (!admin) {
    throw new UnauthorizedError("Admin account not found");
  }

  const valid = await bcrypt.compare(currentPassword, admin.passwordHash);
  if (!valid) {
    throw new BadRequestError("Current password is incorrect");
  }

  const sameAsOld = await bcrypt.compare(newPassword, admin.passwordHash);
  if (sameAsOld) {
    throw new BadRequestError(
      "New password must be different from your current password"
    );
  }

  const newHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);

  await prisma.$transaction(async (tx) => {
    await tx.admin.update({
      where: { id: adminId },
      data: {
        passwordHash: newHash,
        latestUpdatedBy: actorEmail,
      },
    });

    await tx.refreshToken.updateMany({
      where: { adminId, revokedAt: null },
      data: {
        revokedAt: new Date(),
        latestUpdatedBy: actorEmail,
      },
    });

    await recordAuditLog(
      {
        adminId,
        adminEmail: actorEmail,
        action: "ADMIN_PASSWORD_CHANGED",
        entityType: "Admin",
        entityId: adminId,
        ipAddress,
      },
      tx
    );
  });

  invalidateAdminCache(adminId);
}
