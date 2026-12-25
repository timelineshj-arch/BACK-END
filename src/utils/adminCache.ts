import { Permission } from "../types/permissions";

export interface CachedAdminRecord {
  id: string;
  name: string;
  email: string;
  role: "SUPER_ADMIN" | "NORMAL_ADMIN";
  isActive: boolean;
  permissions: Permission[];
  createdDate: Date;
  updatedDate: Date;
  createdBy: string;
  latestUpdatedBy: string;
}

interface CacheEntry {
  record: CachedAdminRecord;
  expiresAt: number;
}

const CACHE_TTL_MS = 60_000;
const cache = new Map<string, CacheEntry>();

export function getCachedAdmin(adminId: string): CachedAdminRecord | null {
  const entry = cache.get(adminId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    cache.delete(adminId);
    return null;
  }
  return entry.record;
}

export function setCachedAdmin(record: CachedAdminRecord): void {
  cache.set(record.id, {
    record,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
}

export function invalidateAdminCache(adminId?: string): void {
  if (adminId) {
    cache.delete(adminId);
  } else {
    cache.clear();
  }
}
