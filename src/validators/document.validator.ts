import { DocumentCategory, DocumentEntityType } from "@prisma/client";
import { z } from "zod";

const isoDateOptional = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD")
  .optional()
  .or(z.literal(""));

export const documentIdParamSchema = z.object({
  id: z.string().uuid("Invalid document ID"),
});

export const uploadDocumentBodySchema = z
  .object({
    entityType: z.nativeEnum(DocumentEntityType),
    companyId: z.string().uuid("Invalid company ID").optional(),
    employeeId: z.string().uuid("Invalid employee ID").optional(),
    companyOwnerId: z.string().uuid("Invalid owner ID").optional(),
    category: z.nativeEnum(DocumentCategory),
    issueDate: isoDateOptional,
    expiryDate: isoDateOptional,
    replaceExisting: z
      .union([z.boolean(), z.enum(["true", "false"])])
      .optional()
      .transform((val) => val === true || val === "true"),
  })
  .superRefine((data, ctx) => {
    if (data.entityType === "COMPANY" && !data.companyId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "companyId is required for COMPANY documents",
        path: ["companyId"],
      });
    }
    if (data.entityType === "EMPLOYEE" && !data.employeeId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "employeeId is required for EMPLOYEE documents",
        path: ["employeeId"],
      });
    }
    if (data.entityType === "COMPANY_OWNER") {
      if (!data.companyOwnerId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "companyOwnerId is required for COMPANY_OWNER documents",
          path: ["companyOwnerId"],
        });
      }
      if (
        data.category !== "EMIRATES_ID_COPY" &&
        data.category !== "PASSPORT_COPY"
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            "Company owners only support Emirates ID Copy and Passport Copy documents",
          path: ["category"],
        });
      }
    }
  });

export const replaceDocumentBodySchema = z.object({
  issueDate: isoDateOptional,
  expiryDate: isoDateOptional,
  replaceFile: z
    .union([z.boolean(), z.enum(["true", "false"])])
    .optional()
    .transform((val) =>
      val === undefined ? undefined : val === true || val === "true"
    ),
});

export const updateDocumentMetadataSchema = z.object({
  issueDate: isoDateOptional.nullable(),
  expiryDate: isoDateOptional.nullable(),
});
