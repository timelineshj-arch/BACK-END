import { NextFunction, Request, Response } from "express";
import { ZodError, ZodSchema } from "zod";
import { BadRequestError } from "../utils/errors";

export interface ValidationIssueItem {
  path: Array<string | number>;
  message: string;
}

function formatZodValidation(error: ZodError): {
  summaryMessage: string;
  fieldErrors: Record<string, string[]>;
  issues: ValidationIssueItem[];
} {
  const fieldErrors: Record<string, string[]> = {};
  const issues: ValidationIssueItem[] = [];

  for (const issue of error.issues) {
    const pathKey = issue.path.length > 0 ? issue.path.join(".") : "_form";
    if (!fieldErrors[pathKey]) {
      fieldErrors[pathKey] = [];
    }
    if (!fieldErrors[pathKey].includes(issue.message)) {
      fieldErrors[pathKey].push(issue.message);
    }
    issues.push({
      path: issue.path,
      message: issue.message,
    });
  }

  const firstMessage = issues[0]?.message;
  const summaryMessage =
    firstMessage && issues.length === 1
      ? firstMessage
      : firstMessage
        ? `Validation failed: ${firstMessage}`
        : "Validation failed";

  return { summaryMessage, fieldErrors, issues };
}

export function validateBody<T>(schema: ZodSchema<T>) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      const formatted = formatZodValidation(parsed.error);
      next(
        new BadRequestError(formatted.summaryMessage, {
          fieldErrors: formatted.fieldErrors,
          issues: formatted.issues,
        })
      );
      return;
    }
    req.body = parsed.data;
    next();
  };
}

export function validateQuery<T>(schema: ZodSchema<T>) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.query);
    if (!parsed.success) {
      const formatted = formatZodValidation(parsed.error);
      next(
        new BadRequestError(formatted.summaryMessage, {
          fieldErrors: formatted.fieldErrors,
          issues: formatted.issues,
        })
      );
      return;
    }
    req.query = parsed.data as Record<string, string>;
    next();
  };
}

export function validateParams<T>(schema: ZodSchema<T>) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.params);
    if (!parsed.success) {
      const formatted = formatZodValidation(parsed.error);
      next(
        new BadRequestError(formatted.summaryMessage, {
          fieldErrors: formatted.fieldErrors,
          issues: formatted.issues,
        })
      );
      return;
    }
    req.params = parsed.data as Record<string, string>;
    next();
  };
}
