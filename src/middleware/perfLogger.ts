import { NextFunction, Request, Response } from "express";
import { env } from "../config/env";

export const isPerfLoggingEnabled =
  env.NODE_ENV === "development" || process.env.PERF_LOG === "true";

export function requestPerfLogger(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (!isPerfLoggingEnabled) {
    next();
    return;
  }

  const startNs = process.hrtime.bigint();

  res.on("finish", () => {
    const totalMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;
    const path = req.originalUrl.split("?")[0];
    console.info(
      `[perf] ${req.method} ${path} status=${res.statusCode} total=${totalMs.toFixed(1)}ms`
    );
  });

  next();
}
