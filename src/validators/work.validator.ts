import { CompletionStatus, WorkStatus } from "@prisma/client";
import { z } from "zod";

const isoDateRequired = z
  .string()
  .trim()
  .min(1, "To-do date is required")
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Please enter a valid to-do date");

const isoDateOptional = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD")
  .optional()
  .or(z.literal(""));

export const workIdParamSchema = z.object({
  id: z.string().uuid("Invalid work ID"),
});

export const listWorksQuerySchema = z.object({
  viewMode: z.enum(["today", "date", "all"]).optional().default("today"),
  selectedDate: isoDateOptional.default(""),
  search: z.string().optional().default(""),
  companyId: z.string().uuid().optional().or(z.literal("")),
  dateFilter: isoDateOptional.default(""),
  completionStatus: z
    .union([z.nativeEnum(CompletionStatus), z.literal("")])
    .optional()
    .default(""),
  status: z
    .union([z.nativeEnum(WorkStatus), z.literal("")])
    .optional()
    .default(""),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(200).optional().default(50),
});

export const listWorksSectionsQuerySchema = z.object({
  search: z.string().optional().default(""),
  companyId: z.string().uuid().optional().or(z.literal("")),
  completionStatus: z
    .union([z.nativeEnum(CompletionStatus), z.literal("")])
    .optional()
    .default(""),
  status: z
    .union([z.nativeEnum(WorkStatus), z.literal("")])
    .optional()
    .default(""),
  todayLimit: z.coerce.number().int().min(1).max(200).optional().default(100),
  upcomingLimit: z.coerce.number().int().min(1).max(200).optional().default(50),
  previousLimit: z.coerce.number().int().min(1).max(200).optional().default(50),
});

const workBaseFields = {
  companyId: z
    .string()
    .uuid("Please select a valid company")
    .nullable()
    .optional()
    .or(z.literal("")),
  customCompanyName: z
    .string()
    .trim()
    .max(250, "Company or individual name must be at most 250 characters")
    .nullable()
    .optional()
    .or(z.literal("")),
  title: z
    .string()
    .trim()
    .min(1, "Work title is required")
    .max(250, "Work title must be at most 250 characters"),
  description: z
    .string()
    .trim()
    .min(1, "Work description is required")
    .max(4000, "Work description is too long"),
  todoDate: isoDateRequired,
};

function validateWorkCompanyAssignment(
  val: { companyId?: string | null; customCompanyName?: string | null },
  ctx: z.RefinementCtx
) {
  const cid = (val.companyId ?? "").trim();
  const custom = (val.customCompanyName ?? "").trim();
  if (!cid && !custom) {
    if (val.companyId === null || val.customCompanyName !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["customCompanyName"],
        message: "Please enter a company name or individual name",
      });
    } else {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["companyId"],
        message: "Please select a company or choose Other",
      });
    }
  }
}

export const createWorkSchema = z
  .object(workBaseFields)
  .superRefine(validateWorkCompanyAssignment);

export const updateWorkSchema = z
  .object(workBaseFields)
  .superRefine(validateWorkCompanyAssignment);

export const updateWorkStatusSchema = z.object({
  status: z.nativeEnum(WorkStatus),
});

export const migrateLocalWorksSchema = z.object({
  works: z
    .array(
      z.object({
        id: z.string().min(1),
        companyName: z.string().trim().min(1),
        title: z.string().trim().max(250).optional(),
        description: z.string().trim().min(1),
        todoDate: isoDateRequired,
        completionStatus: z.nativeEnum(CompletionStatus).default("pending"),
        status: z.nativeEnum(WorkStatus).default("under_process"),
        createdAt: z.string().optional(),
        completedAt: z.string().nullable().optional(),
      })
    )
    .max(500),
});
