import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  PORT: z.coerce.number().int().positive().default(5000),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  FRONTEND_URL: z.string().default("http://localhost:3000"),
  JWT_ACCESS_SECRET: z
    .string()
    .min(16, "JWT_ACCESS_SECRET must be at least 16 characters"),
  JWT_REFRESH_SECRET: z
    .string()
    .min(16, "JWT_REFRESH_SECRET must be at least 16 characters"),
  JWT_ACCESS_EXPIRES_IN: z.string().default("15m"),
  JWT_REFRESH_EXPIRES_IN: z.string().default("7d"),
  CREDENTIALS_ENCRYPTION_KEY: z.string().optional().default(""),
  INITIAL_SUPER_ADMIN_NAME: z.string().optional().default(""),
  INITIAL_SUPER_ADMIN_EMAIL: z.string().optional().default(""),
  INITIAL_SUPER_ADMIN_PASSWORD: z.string().optional().default(""),
  CLOUDINARY_CLOUD_NAME: z.string().optional().default(""),
  CLOUDINARY_API_KEY: z.string().optional().default(""),
  CLOUDINARY_API_SECRET: z.string().optional().default(""),
  MAX_FILE_SIZE_MB: z.coerce.number().positive().max(50).default(10),
  BUSINESS_TIMEZONE: z.string().default("Asia/Dubai"),
  EXPIRY_CRON_SCHEDULE: z.string().default("0 8 * * *"),
  COOKIE_SECURE: z
    .enum(["true", "false"])
    .optional()
    .default("false")
    .transform((v) => v === "true"),
  AUTO_MIGRATE_ON_STARTUP: z
    .enum(["true", "false"])
    .optional()
    .default("true")
    .transform((v) => v === "true"),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error("Invalid backend environment configuration:");
  console.error(parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;

const cloudinaryParts = [
  env.CLOUDINARY_CLOUD_NAME,
  env.CLOUDINARY_API_KEY,
  env.CLOUDINARY_API_SECRET,
];
const configuredCloudinaryParts = cloudinaryParts.filter(Boolean).length;
if (configuredCloudinaryParts > 0 && configuredCloudinaryParts < 3) {
  console.warn(
    "[config] Partial Cloudinary credentials detected. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET together."
  );
}

export const ALLOWED_ORIGINS = env.FRONTEND_URL.split(",")
  .map((o) => o.trim())
  .filter(Boolean);
