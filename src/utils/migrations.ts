import { execFile } from "child_process";
import fs from "fs";
import path from "path";
import { promisify } from "util";
import { env } from "../config/env";
import { prisma } from "../config/prisma";

const execFileAsync = promisify(execFile);

function getLocalMigrationNames(backendRoot: string): string[] {
  const migrationsDir = path.join(backendRoot, "prisma", "migrations");
  if (!fs.existsSync(migrationsDir)) return [];

  return fs
    .readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

async function hasUnappliedMigrations(localMigrations: string[]): Promise<boolean> {
  if (localMigrations.length === 0) return false;

  try {
    const applied = await prisma.$queryRaw<Array<{ migration_name: string }>>`
      SELECT migration_name
      FROM "_prisma_migrations"
      WHERE finished_at IS NOT NULL
        AND rolled_back_at IS NULL
    `;
    const appliedSet = new Set(applied.map((row) => row.migration_name));
    return localMigrations.some((name) => !appliedSet.has(name));
  } catch {
    // _prisma_migrations table does not exist yet on a fresh database
    return true;
  }
}

/**
 * Applies any pending Prisma migrations non-destructively on startup.
 * Skips spawning the Prisma CLI when all local migrations are already recorded
 * in `_prisma_migrations`, avoiding unnecessary advisory locks on pooled DBs.
 */
export async function runPendingMigrations(): Promise<void> {
  if (!env.AUTO_MIGRATE_ON_STARTUP) {
    console.info("[migrations] AUTO_MIGRATE_ON_STARTUP=false; skipping.");
    return;
  }

  const backendRoot = path.resolve(__dirname, "../..");
  const localMigrations = getLocalMigrationNames(backendRoot);
  const needsMigrate = await hasUnappliedMigrations(localMigrations);

  if (!needsMigrate) {
    return;
  }

  const binName = process.platform === "win32" ? "prisma.cmd" : "prisma";
  const localPrismaBin = path.join(backendRoot, "node_modules", ".bin", binName);

  const command = fs.existsSync(localPrismaBin) ? localPrismaBin : "npx";
  const args =
    command === "npx"
      ? ["prisma", "migrate", "deploy"]
      : ["migrate", "deploy"];

  console.info("[migrations] Applying pending Prisma migrations...");

  try {
    const { stdout, stderr } = await execFileAsync(command, args, {
      cwd: backendRoot,
      env: process.env,
      timeout: 60_000,
    });

    if (stdout?.trim()) {
      console.info(stdout.trim());
    }
    if (stderr?.trim()) {
      console.warn(stderr.trim());
    }
  } catch (err) {
    const details =
      err instanceof Error
        ? err.message
        : "Unknown error running prisma migrate deploy";
    console.error("[migrations] Failed to deploy migrations:", details);
    throw err;
  }
}
