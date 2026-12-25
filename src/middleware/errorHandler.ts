import { NextFunction, Request, Response } from "express";
import { Prisma } from "@prisma/client";
import multer from "multer";
import { env } from "../config/env";
import { AppError } from "../utils/errors";

export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json({
    success: false,
    message: `Cannot ${req.method} ${req.originalUrl}`,
    error: {
      code: "ROUTE_NOT_FOUND",
      message: `Cannot ${req.method} ${req.originalUrl}`,
    },
  });
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof AppError) {
    const detailsObj =
      err.details &&
      typeof err.details === "object" &&
      "fieldErrors" in err.details
        ? (err.details as {
            fieldErrors: Record<string, string[]>;
            issues?: Array<{ path: Array<string | number>; message: string }>;
          })
        : null;

    res.status(err.statusCode).json({
      success: false,
      message: err.message,
      ...(detailsObj?.issues ? { errors: detailsObj.issues } : {}),
      error: {
        code: err.code,
        message: err.message,
        ...(detailsObj
          ? { details: detailsObj.fieldErrors }
          : err.details
            ? { details: err.details }
            : {}),
      },
    });
    return;
  }

  if (err instanceof multer.MulterError) {
    const message =
      err.code === "LIMIT_FILE_SIZE"
        ? `File size exceeds the allowed limit of ${env.MAX_FILE_SIZE_MB} MB.`
        : err.message;
    const status = err.code === "LIMIT_FILE_SIZE" ? 413 : 400;
    res.status(status).json({
      success: false,
      message,
      error: {
        code: "UPLOAD_ERROR",
        message,
        details: { file: [message] },
      },
    });
    return;
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2002") {
      const msg = "A record with this unique value already exists.";
      res.status(409).json({
        success: false,
        message: msg,
        error: {
          code: "CONFLICT",
          message: msg,
        },
      });
      return;
    }
    if (err.code === "P2003") {
      const msg = "Referenced record does not exist or is in use.";
      res.status(400).json({
        success: false,
        message: msg,
        error: {
          code: "FOREIGN_KEY_ERROR",
          message: msg,
        },
      });
      return;
    }
    if (err.code === "P2025") {
      const msg = "Requested record was not found.";
      res.status(404).json({
        success: false,
        message: msg,
        error: {
          code: "NOT_FOUND",
          message: msg,
        },
      });
      return;
    }
    if (err.code === "P2028") {
      const msg = "Database operation timed out. Please try again.";
      res.status(503).json({
        success: false,
        message: msg,
        error: {
          code: "DATABASE_TIMEOUT",
          message: msg,
        },
      });
      return;
    }
    if (err.code === "P1001" || err.code === "P1008" || err.code === "P1017") {
      const msg = "Database connection is temporarily unavailable. Please retry.";
      res.status(503).json({
        success: false,
        message: msg,
        error: {
          code: "DATABASE_UNAVAILABLE",
          message: msg,
        },
      });
      return;
    }
  }

  console.error("Unhandled error:", err);

  const safeMsg =
    env.NODE_ENV === "production"
      ? "An unexpected server error occurred. Please try again."
      : err instanceof Error
        ? err.message
        : "Internal server error";

  res.status(500).json({
    success: false,
    message: safeMsg,
    error: {
      code: "INTERNAL_SERVER_ERROR",
      message: safeMsg,
    },
  });
}
