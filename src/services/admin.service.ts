import bcrypt from "bcrypt";
import { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "../utils/errors";
import { recordAuditLog } from "../utils/audit";
import { serializeAdmin } from "../utils/serializers";
import { Permission } from "../types/permissions";
import { invalidateAdminCache } from "../utils/adminCache";

const BCRYPT_ROUNDS = 12;

export async function listAdmins(params: {
  search?: string;
  status?: "all" | "active" | "inactive";
  page: number;
  limit: number;
}) {
  const where: Prisma.AdminWhereInput = {};
  if (params.search?.trim()) {
    const q = params.search.trim();
    where.OR = [
      { name: { contains: q, mode: "insensitive" } },
      { email: { contains: q, mode: "insensitive" } },
    ];
  }
  if (params.status === "active") {
    where.isActive = true;
  } else if (params.status === "inactive") {
    where.isActive = false;
  }

  const skip = (params.page - 1) * params.limit;
  const [total, admins] = await Promise.all([
    prisma.admin.count({ where }),
    prisma.admin.findMany({
      where,
      include: { permissions: true },
      orderBy: [{ role: "asc" }, { createdDate: "desc" }],
      skip,
      take: params.limit,
    }),
  ]);

  return {
    items: admins.map(serializeAdmin),
    meta: {
      page: params.page,
      limit: params.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / params.limit)),
    },
  };
}

export async function getAdminById(id: string) {
  const admin = await prisma.admin.findUnique({
    where: { id },
    include: { permissions: true },
  });
  if (!admin) {
    throw new NotFoundError("Admin not found");
  }
  return serializeAdmin(admin);
}

export async function createNormalAdmin(
  actor: { id: string; email: string },
  data: {
    name: string;
    email: string;
    password: string;
    permissions: Permission[];
  },
  ipAddress?: string
) {
  const email = data.email.trim().toLowerCase();
  const existing = await prisma.admin.findUnique({ where: { email } });
  if (existing) {
    throw new ConflictError("An admin with this email already exists");
  }

  const uniquePermissions = Array.from(new Set(data.permissions));
  const passwordHash = await bcrypt.hash(data.password, BCRYPT_ROUNDS);

  const created = await prisma.$transaction(async (tx) => {
    const admin = await tx.admin.create({
      data: {
        name: data.name.trim(),
        email,
        passwordHash,
        role: "NORMAL_ADMIN",
        isActive: true,
        createdBy: actor.email,
        latestUpdatedBy: actor.email,
        permissions: {
          create: uniquePermissions.map((permission) => ({
            permission,
            createdBy: actor.email,
            latestUpdatedBy: actor.email,
          })),
        },
      },
      include: { permissions: true },
    });

    await recordAuditLog(
      {
        adminId: actor.id,
        adminEmail: actor.email,
        action: "ADMIN_CREATED",
        entityType: "Admin",
        entityId: admin.id,
        newValues: {
          name: admin.name,
          email: admin.email,
          role: admin.role,
          permissions: uniquePermissions,
        },
        ipAddress,
      },
      tx
    );

    return admin;
  });

  return serializeAdmin(created);
}

export async function updateAdmin(
  actor: { id: string; email: string },
  targetId: string,
  data: {
    name: string;
    email: string;
    permissions?: Permission[];
  },
  ipAddress?: string
) {
  const target = await prisma.admin.findUnique({
    where: { id: targetId },
    include: { permissions: true },
  });
  if (!target) {
    throw new NotFoundError("Admin not found");
  }

  if (target.role === "SUPER_ADMIN" && target.id !== actor.id) {
    throw new ForbiddenError("Cannot modify another Super Admin");
  }

  const normalizedEmail = data.email.trim().toLowerCase();
  if (normalizedEmail !== target.email) {
    const conflict = await prisma.admin.findUnique({
      where: { email: normalizedEmail },
    });
    if (conflict) {
      throw new ConflictError("An admin with this email already exists");
    }
  }

  const updated = await prisma.$transaction(async (tx) => {
    if (target.role === "NORMAL_ADMIN" && data.permissions) {
      const uniquePermissions = Array.from(new Set(data.permissions));
      await tx.adminPermission.deleteMany({ where: { adminId: targetId } });
      if (uniquePermissions.length > 0) {
        await tx.adminPermission.createMany({
          data: uniquePermissions.map((permission) => ({
            adminId: targetId,
            permission,
            createdBy: actor.email,
            latestUpdatedBy: actor.email,
          })),
        });
      }
    }

    const admin = await tx.admin.update({
      where: { id: targetId },
      data: {
        name: data.name.trim(),
        email: normalizedEmail,
        latestUpdatedBy: actor.email,
      },
      include: { permissions: true },
    });

    await recordAuditLog(
      {
        adminId: actor.id,
        adminEmail: actor.email,
        action: "ADMIN_UPDATED",
        entityType: "Admin",
        entityId: targetId,
        oldValues: {
          name: target.name,
          email: target.email,
          permissions: target.permissions.map((p) => p.permission),
        },
        newValues: {
          name: admin.name,
          email: admin.email,
          permissions: admin.permissions.map((p) => p.permission),
        },
        ipAddress,
      },
      tx
    );

    return admin;
  });

  invalidateAdminCache(targetId);
  return serializeAdmin(updated);
}

export async function updateAdminStatus(
  actor: { id: string; email: string },
  targetId: string,
  isActive: boolean,
  ipAddress?: string
) {
  if (actor.id === targetId) {
    throw new BadRequestError("You cannot deactivate or change your own status");
  }

  const target = await prisma.admin.findUnique({
    where: { id: targetId },
    include: { permissions: true },
  });
  if (!target) {
    throw new NotFoundError("Admin not found");
  }
  if (target.role === "SUPER_ADMIN") {
    throw new ForbiddenError("Super Admin account cannot be deactivated");
  }

  const updated = await prisma.$transaction(async (tx) => {
    const admin = await tx.admin.update({
      where: { id: targetId },
      data: {
        isActive,
        latestUpdatedBy: actor.email,
      },
      include: { permissions: true },
    });

    if (!isActive) {
      await tx.refreshToken.updateMany({
        where: { adminId: targetId, revokedAt: null },
        data: { revokedAt: new Date(), latestUpdatedBy: actor.email },
      });
    }

    await recordAuditLog(
      {
        adminId: actor.id,
        adminEmail: actor.email,
        action: isActive ? "ADMIN_ACTIVATED" : "ADMIN_DEACTIVATED",
        entityType: "Admin",
        entityId: targetId,
        oldValues: { isActive: target.isActive },
        newValues: { isActive },
        ipAddress,
      },
      tx
    );

    return admin;
  });

  invalidateAdminCache(targetId);
  return serializeAdmin(updated);
}

export async function updateAdminPermissions(
  actor: { id: string; email: string },
  targetId: string,
  permissions: Permission[],
  ipAddress?: string
) {
  if (actor.id === targetId) {
    throw new ForbiddenError("You cannot modify your own permissions");
  }

  const target = await prisma.admin.findUnique({
    where: { id: targetId },
    include: { permissions: true },
  });
  if (!target) {
    throw new NotFoundError("Admin not found");
  }
  if (target.role === "SUPER_ADMIN") {
    throw new ForbiddenError(
      "Super Admin automatically has unrestricted permissions"
    );
  }

  const uniquePermissions = Array.from(new Set(permissions));

  const updated = await prisma.$transaction(async (tx) => {
    await tx.adminPermission.deleteMany({ where: { adminId: targetId } });
    if (uniquePermissions.length > 0) {
      await tx.adminPermission.createMany({
        data: uniquePermissions.map((permission) => ({
          adminId: targetId,
          permission,
          createdBy: actor.email,
          latestUpdatedBy: actor.email,
        })),
      });
    }

    const admin = await tx.admin.update({
      where: { id: targetId },
      data: { latestUpdatedBy: actor.email },
      include: { permissions: true },
    });

    await recordAuditLog(
      {
        adminId: actor.id,
        adminEmail: actor.email,
        action: "ADMIN_PERMISSIONS_UPDATED",
        entityType: "Admin",
        entityId: targetId,
        oldValues: { permissions: target.permissions.map((p) => p.permission) },
        newValues: { permissions: uniquePermissions },
        ipAddress,
      },
      tx
    );

    return admin;
  });

  invalidateAdminCache(targetId);
  return serializeAdmin(updated);
}

export async function resetAdminPassword(
  actor: { id: string; email: string },
  targetId: string,
  newPassword: string,
  ipAddress?: string
): Promise<void> {
  const target = await prisma.admin.findUnique({ where: { id: targetId } });
  if (!target) {
    throw new NotFoundError("Admin not found");
  }
  if (target.role === "SUPER_ADMIN" && target.id !== actor.id) {
    throw new ForbiddenError("Cannot reset another Super Admin's password");
  }

  const passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);

  await prisma.$transaction(async (tx) => {
    await tx.admin.update({
      where: { id: targetId },
      data: {
        passwordHash,
        latestUpdatedBy: actor.email,
      },
    });

    await tx.refreshToken.updateMany({
      where: { adminId: targetId, revokedAt: null },
      data: { revokedAt: new Date(), latestUpdatedBy: actor.email },
    });

    await recordAuditLog(
      {
        adminId: actor.id,
        adminEmail: actor.email,
        action: "ADMIN_PASSWORD_RESET",
        entityType: "Admin",
        entityId: targetId,
        ipAddress,
      },
      tx
    );
  });
  invalidateAdminCache(targetId);
}

export async function deleteNormalAdmin(
  actor: { id: string; email: string },
  targetId: string,
  ipAddress?: string
): Promise<void> {
  if (actor.id === targetId) {
    throw new BadRequestError("You cannot delete your own account");
  }

  const target = await prisma.admin.findUnique({ where: { id: targetId } });
  if (!target) {
    throw new NotFoundError("Admin not found");
  }
  if (target.role === "SUPER_ADMIN") {
    throw new ForbiddenError("Super Admin account cannot be deleted");
  }

  await prisma.$transaction(async (tx) => {
    await tx.admin.delete({ where: { id: targetId } });

    await recordAuditLog(
      {
        adminId: actor.id,
        adminEmail: actor.email,
        action: "ADMIN_DELETED",
        entityType: "Admin",
        entityId: targetId,
        oldValues: { name: target.name, email: target.email },
        ipAddress,
      },
      tx
    );
  });
  invalidateAdminCache(targetId);
}
