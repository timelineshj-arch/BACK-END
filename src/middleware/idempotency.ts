import crypto from "crypto";
import { NextFunction, Request, Response } from "express";

const MUTATION_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const inFlightRequests = new Map<string, number>();
const MAX_LOCK_AGE_MS = 35_000;

/**
 * Prevents concurrent identical mutating requests from creating duplicate
 * records when users double-click submit/confirm/delete controls.
 */
export function preventDuplicateSubmissions(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (!MUTATION_METHODS.has(req.method)) {
    next();
    return;
  }

  // Multipart streams are parsed by Multer inside route handlers; let route handle those
  if (req.is("multipart/form-data")) {
    next();
    return;
  }

  const explicitKey = req.headers["x-idempotency-key"];
  const actorToken =
    (req.cookies?.tbs_access_token as string | undefined) ||
    req.headers.authorization ||
    req.ip ||
    "anon";
  const actorHash = crypto
    .createHash("sha256")
    .update(actorToken)
    .digest("hex")
    .slice(0, 16);

  const bodyDigest = crypto
    .createHash("sha256")
    .update(JSON.stringify(req.body ?? {}))
    .digest("hex")
    .slice(0, 16);

  const lockKey =
    typeof explicitKey === "string" && explicitKey.trim()
      ? `${actorHash}:${req.method}:${req.originalUrl}:${explicitKey.trim()}`
      : `${actorHash}:${req.method}:${req.originalUrl}:${bodyDigest}`;

  const now = Date.now();
  const startedAt = inFlightRequests.get(lockKey);
  if (startedAt !== undefined && now - startedAt < MAX_LOCK_AGE_MS) {
    res.status(409).json({
      success: false,
      message: "This request is already being processed. Please wait.",
      error: {
        code: "DUPLICATE_IN_FLIGHT",
        message: "This request is already being processed. Please wait.",
      },
    });
    return;
  }

  inFlightRequests.set(lockKey, now);

  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    inFlightRequests.delete(lockKey);
  };

  res.once("finish", release);
  res.once("close", release);
  next();
}
