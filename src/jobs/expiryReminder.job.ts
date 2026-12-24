import cron, { ScheduledTask } from "node-cron";
import { env } from "../config/env";
import { prisma } from "../config/prisma";
import { runExpiryCheck } from "../services/expiry.service";

const JOB_NAME = "expiry_reminder_daily";
const LOCK_TTL_MS = 10 * 60 * 1000;

let registeredTask: ScheduledTask | null = null;

/**
 * Executes the expiry reminder job with a database-backed distributed lock
 * to avoid duplicate runs across multiple backend instances.
 */
export async function executeExpiryReminderJob(
  actorEmail = "system:expiry-cron"
): Promise<{ skipped?: boolean; checkedTargets?: number; created?: number; updated?: number }> {
  const now = new Date();
  const lockedUntil = new Date(now.getTime() + LOCK_TTL_MS);

  const acquired = await prisma.$transaction(async (tx) => {
    const existing = await tx.cronJobLock.findUnique({
      where: { jobName: JOB_NAME },
    });

    if (existing && existing.lockedUntil.getTime() > now.getTime()) {
      return false;
    }

    await tx.cronJobLock.upsert({
      where: { jobName: JOB_NAME },
      create: {
        jobName: JOB_NAME,
        lockedUntil,
        lastRunAt: now,
        lastStatus: "RUNNING",
        createdBy: actorEmail,
        latestUpdatedBy: actorEmail,
      },
      update: {
        lockedUntil,
        lastRunAt: now,
        lastStatus: "RUNNING",
        latestUpdatedBy: actorEmail,
      },
    });
    return true;
  });

  if (!acquired) {
    return { skipped: true };
  }

  try {
    const result = await runExpiryCheck(actorEmail);
    await prisma.cronJobLock.update({
      where: { jobName: JOB_NAME },
      data: {
        lockedUntil: new Date(),
        lastStatus: `SUCCESS (checked=${result.checkedTargets}, created=${result.created}, updated=${result.updated})`,
        latestUpdatedBy: actorEmail,
      },
    });
    console.info(
      `[expiry-cron] Completed: checked=${result.checkedTargets}, created=${result.created}, updated=${result.updated}`
    );
    return result;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown cron error";
    await prisma.cronJobLock.update({
      where: { jobName: JOB_NAME },
      data: {
        lockedUntil: new Date(),
        lastStatus: `ERROR: ${message.slice(0, 200)}`,
        latestUpdatedBy: actorEmail,
      },
    });
    console.error("[expiry-cron] Failed:", err);
    throw err;
  }
}

export function startExpiryReminderJob(): void {
  if (registeredTask) {
    return;
  }

  if (!cron.validate(env.EXPIRY_CRON_SCHEDULE)) {
    console.error(
      `[expiry-cron] Invalid cron schedule "${env.EXPIRY_CRON_SCHEDULE}". Job not started.`
    );
    return;
  }

  registeredTask = cron.schedule(
    env.EXPIRY_CRON_SCHEDULE,
    () => {
      void executeExpiryReminderJob().catch((err) => {
        console.error("[expiry-cron] Unhandled execution error:", err);
      });
    },
    {
      timezone: env.BUSINESS_TIMEZONE,
    }
  );

  console.info(
    `[expiry-cron] Scheduled "${env.EXPIRY_CRON_SCHEDULE}" (${env.BUSINESS_TIMEZONE})`
  );
}

export function stopExpiryReminderJob(): void {
  if (registeredTask) {
    registeredTask.stop();
    registeredTask = null;
  }
}
