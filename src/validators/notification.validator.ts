import { z } from "zod";

export const notificationIdParamSchema = z.object({
  id: z.string().uuid("Invalid notification ID"),
});

export const listNotificationsQuerySchema = z.object({
  entityType: z
    .enum(["all", "COMPANY", "EMPLOYEE"])
    .optional()
    .default("all"),
  milestone: z
    .enum(["all", "DAYS_30", "DAYS_7", "DAY_1", "EXPIRY_DAY", "EXPIRED"])
    .optional()
    .default("all"),
  readState: z.enum(["all", "unread", "read"]).optional().default("all"),
  search: z.string().optional().default(""),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
});
