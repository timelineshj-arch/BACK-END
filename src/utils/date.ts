import { env } from "../config/env";

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Returns today's YYYY-MM-DD calendar date in the configured business timezone (default Asia/Dubai).
 */
export function getTodayDateInTimezone(
  timeZone: string = env.BUSINESS_TIMEZONE
): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(new Date());
}

/**
 * Converts a YYYY-MM-DD string to a UTC midnight Date object for Prisma @db.Date storage.
 */
export function parseDateOnly(value: string): Date {
  if (!ISO_DATE_REGEX.test(value)) {
    throw new Error(`Invalid date-only format: ${value}`);
  }
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    throw new Error(`Invalid calendar date: ${value}`);
  }
  return dt;
}

export function parseOptionalDateOnly(
  value: string | null | undefined
): Date | null {
  if (!value || !value.trim()) {
    return null;
  }
  return parseDateOnly(value.trim());
}

/**
 * Formats a Prisma @db.Date Date object back to YYYY-MM-DD.
 */
export function formatDateOnly(date: Date | null | undefined): string | null {
  if (!date) return null;
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Returns integer days remaining from today (in business timezone) until expiryDate.
 * Positive = future, 0 = today, Negative = expired.
 */
export function getDaysRemainingInTimezone(
  expiryDate: Date,
  timeZone: string = env.BUSINESS_TIMEZONE
): number {
  const todayStr = getTodayDateInTimezone(timeZone);
  const todayUtc = parseDateOnly(todayStr);
  const expiryStr = formatDateOnly(expiryDate)!;
  const expiryUtc = parseDateOnly(expiryStr);
  const diffMs = expiryUtc.getTime() - todayUtc.getTime();
  return Math.round(diffMs / (1000 * 60 * 60 * 24));
}

export function addDaysToDateOnly(dateStr: string, days: number): Date {
  const dt = parseDateOnly(dateStr);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt;
}
