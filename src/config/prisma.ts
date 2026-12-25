import { PrismaClient } from "@prisma/client";
import { env } from "./env";

declare global {
  var __prisma: PrismaClient | undefined;
}

function buildDatasourceUrl(): string {
  const base = env.DATABASE_URL;
  if (base.includes("connect_timeout=")) {
    return base;
  }
  const sep = base.includes("?") ? "&" : "?";
  return `${base}${sep}connect_timeout=15`;
}

function createPrismaClient(): PrismaClient {
  return new PrismaClient({
    datasourceUrl: buildDatasourceUrl(),
    log: env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
    transactionOptions: {
      maxWait: 15_000,
      timeout: 30_000,
    },
  });
}

export const prisma = global.__prisma ?? createPrismaClient();

if (env.NODE_ENV !== "production") {
  global.__prisma = prisma;
}
