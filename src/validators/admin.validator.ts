import { z } from "zod";
import { ALL_PERMISSIONS } from "../types/permissions";

const permissionEnum = z.enum(ALL_PERMISSIONS);

export const adminIdParamSchema = z.object({
  id: z.string().uuid("Invalid admin ID"),
});

export const listAdminsQuerySchema = z.object({
  search: z.string().optional().default(""),
  status: z.enum(["all", "active", "inactive"]).optional().default("all"),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
});

export const createAdminSchema = z
  .object({
    name: z.string().trim().min(2, "Name must be at least 2 characters").max(100),
    email: z.string().trim().email("Please enter a valid email address"),
    password: z
      .string()
      .min(8, "Password must be at least 8 characters")
      .max(128),
    confirmPassword: z.string().min(1, "Please confirm the password"),
    permissions: z.array(permissionEnum).default([]),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

export const updateAdminSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(100),
  email: z.string().trim().email("Please enter a valid email address"),
  permissions: z.array(permissionEnum).optional(),
});

export const updateAdminStatusSchema = z.object({
  isActive: z.boolean(),
});

export const updateAdminPermissionsSchema = z.object({
  permissions: z.array(permissionEnum),
});

export const resetAdminPasswordSchema = z
  .object({
    newPassword: z
      .string()
      .min(8, "Password must be at least 8 characters")
      .max(128),
    confirmPassword: z.string().min(1, "Please confirm the password"),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });
