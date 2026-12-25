import { env } from "./config/env";
import { prisma } from "./config/prisma";
import { createApp } from "./app";
import { runPendingMigrations } from "./utils/migrations";
import { seedInitialSuperAdmin } from "./services/seed.service";
import {
  startExpiryReminderJob,
  stopExpiryReminderJob,
} from "./jobs/expiryReminder.job";

async function bootstrap() {
  await runPendingMigrations();
  await prisma.$connect();
  await prisma.$queryRaw`SELECT 1`;
  await seedInitialSuperAdmin();

  const app = createApp();
  const server = app.listen(env.PORT, () => {
    console.info(
      `[server] Timeline Businessmen Services API listening on port ${env.PORT} (${env.NODE_ENV})`
    );
  });

  startExpiryReminderJob();

  const shutdown = async (signal: string) => {
    console.info(`[server] Received ${signal}, shutting down gracefully...`);
    stopExpiryReminderJob();
    server.close(async () => {
      await prisma.$disconnect();
      process.exit(0);
    });
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

bootstrap().catch(async (err) => {
  console.error("[server] Fatal startup error:", err);
  await prisma.$disconnect();
  process.exit(1);
});
