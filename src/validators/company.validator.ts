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

export const companyIdParamSchema = z.object({
  id: z.string().uuid("Invalid company ID"),
});

export const ownerParamsSchema = z.object({
  id: z.string().uuid("Invalid company ID"),
  ownerId: z.string().uuid("Invalid owner ID"),
});

export const additionalFieldParamsSchema = z.object({
  id: z.string().uuid("Invalid company ID"),
  fieldId: z.string().uuid("Invalid field ID"),
});

export const listCompaniesQuerySchema = z.object({
  search: z.string().optional().default(""),
  companyName: z.string().optional().default(""),
  expiryStatus: z
    .enum(["all", "valid", "upcoming", "expired"])
    .optional()
    .default("all"),
  issueDate: z.string().optional().default(""),
  expiryDate: z.string().optional().default(""),
  upcomingExpiry: z
    .enum(["true", "false", ""])
    .optional()
    .default(""),
  expiredDocuments: z
    .enum(["true", "false", ""])
    .optional()
    .default(""),
  sortBy: z
    .enum(["name", "expiryDate", "tradeLicenceDate", "createdDate"])
    .optional()
    .default("createdDate"),
  sortOrder: z.enum(["asc", "desc"]).optional().default("desc"),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(15),
});

export const ownerInputSchema = z.object({
  name: z.string().trim().min(1, "Owner name is required").max(120),
  phone: z.string().trim().max(40).optional().default(""),
  email: optionalEmail.default(""),
  emiratesId: z.string().trim().max(40).optional().default(""),
});

export const additionalFieldInputSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(120),
  username: z.string().trim().min(1, "Username is required").max(180),
  password: z.string().min(1, "Password is required").max(500),
});

export const updateAdditionalFieldSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(120),
  username: z.string().trim().min(1, "Username is required").max(180),
  password: z.string().max(500).optional(),
});

export const createCompanySchema = z.object({
  name: z.string().trim().min(1, "Company name is required").max(180),
  email: optionalEmail.default(""),
  phone: z.string().trim().max(40).optional().default(""),
  alternativePhone: z.string().trim().max(40).optional().default(""),
  issueDate: optionalDate,
  expiryDate: optionalDate,
  tradeLicenceDate: optionalDate,
  eChannelIssueDate: optionalDate,
  eChannelDate: optionalDate,
  establishmentCardDate: optionalDate,
  tenancyDate: optionalDate,
  owners: z.array(ownerInputSchema).optional(),
  additionalFields: z.array(additionalFieldInputSchema).optional(),
});

export const updateCompanySchema = z.object({
  name: z.string().trim().min(1, "Company name is required").max(180),
  email: optionalEmail.default(""),
  phone: z.string().trim().max(40).optional().default(""),
  alternativePhone: z.string().trim().max(40).optional().default(""),
  issueDate: optionalDate,
  expiryDate: optionalDate,
  tradeLicenceDate: optionalDate,
  eChannelIssueDate: optionalDate,
  eChannelDate: optionalDate,
  establishmentCardDate: optionalDate,
  tenancyDate: optionalDate,
});

export const updateEChannelDatesSchema = z.object({
  issueDate: optionalDate,
  expiryDate: optionalDate,
});
