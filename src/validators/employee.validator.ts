import { DocumentCategory } from "@prisma/client";
import { z } from "zod";

const optionalEmail = z
  .string()
  .trim()
  .email("Please enter a valid email address")
  .optional()
  .or(z.literal(""));

const optionalDate = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD")
  .optional()
  .or(z.literal(""))
  .nullable();

export const employeeIdParamSchema = z.object({
  id: z.string().uuid("Invalid employee ID"),
});

export const listEmployeesQuerySchema = z.object({
  companyId: z.string().uuid().optional().or(z.literal("")),
  search: z.string().optional().default(""),
  expiryStatus: z
    .enum(["all", "valid", "upcoming", "expired"])
    .optional()
    .default("all"),
  documentCategory: z
    .union([z.nativeEnum(DocumentCategory), z.literal("")])
    .optional()
    .default(""),
  sortBy: z
    .enum(["name", "expiryDate", "createdDate"])
    .optional()
    .default("createdDate"),
  sortOrder: z.enum(["asc", "desc"]).optional().default("desc"),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(15),
});

export const createEmployeeSchema = z.object({
  name: z.string().trim().min(1, "Employee name is required").max(150),
  email: optionalEmail.default(""),
  phone: z.string().trim().max(40).optional().default(""),
  issueDate: optionalDate,
  expiryDate: optionalDate,
  labourCardNumber: z.string().trim().max(60).optional().default(""),
  emiratesIdNumber: z.string().trim().max(60).optional().default(""),
});

export const updateEmployeeSchema = createEmployeeSchema.extend({
  companyId: z.string().uuid("Invalid company ID").optional(),
});
