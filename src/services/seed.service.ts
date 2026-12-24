import bcrypt from "bcrypt";
import { env } from "../config/env";
import { prisma } from "../config/prisma";

const BCRYPT_ROUNDS = 12;

/**
 * Idempotently seeds the initial Super Admin from environment variables.
 * Never resets an existing Super Admin's password or profile on restart.
 */
export async function seedInitialSuperAdmin(): Promise<void> {
  const name = env.INITIAL_SUPER_ADMIN_NAME.trim();
  const email = env.INITIAL_SUPER_ADMIN_EMAIL.trim().toLowerCase();
  const password = env.INITIAL_SUPER_ADMIN_PASSWORD;

  if (!name || !email || !password) {
    console.warn(
      "[seed] INITIAL_SUPER_ADMIN_* env vars not fully configured; skipping initial Super Admin seed."
    );
    return;
  }

  const existing = await prisma.admin.findUnique({
    where: { email },
    select: { id: true, role: true },
  });

  if (existing) {
    return;
  }

  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

  await prisma.$transaction(async (tx) => {
    const created = await tx.admin.create({
      data: {
        name,
        email,
        passwordHash,
        role: "SUPER_ADMIN",
        isActive: true,
        createdBy: "system",
        latestUpdatedBy: "system",
      },
    });

    await tx.auditLog.create({
      data: {
        adminId: created.id,
        adminEmail: "system",
        action: "SUPER_ADMIN_SEEDED",
        entityType: "Admin",
        entityId: created.id,
        newValues: { name, email, role: "SUPER_ADMIN" },
        createdBy: "system",
        latestUpdatedBy: "system",
      },
    });
  });

  console.info(`[seed] Initial Super Admin created for ${email}`);
}
