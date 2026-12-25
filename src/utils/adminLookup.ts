import { AdminRole } from "@prisma/client";
import { prisma } from "../config/prisma";
import { ALL_PERMISSIONS, Permission } from "../types/permissions";
import { CachedAdminRecord } from "./adminCache";

interface AdminLookupRow {
  id: string;
  name: string;
  email: string;
  password_hash: string;
  role: AdminRole;
  is_active: boolean;
  created_date: Date;
  updated_date: Date;
  created_by: string;
  latest_updated_by: string;
  permissions: string[] | null;
}

export interface AdminWithAuthRecord {
  record: CachedAdminRecord;
  passwordHash: string;
}

function mapAdminRow(row: AdminLookupRow): AdminWithAuthRecord {
  const permissions: Permission[] =
    row.role === "SUPER_ADMIN"
      ? [...ALL_PERMISSIONS]
      : ((row.permissions ?? []).filter(Boolean) as Permission[]);

  return {
    passwordHash: row.password_hash,
    record: {
      id: row.id,
      name: row.name,
      email: row.email,
      role: row.role,
      isActive: row.is_active,
      permissions,
      createdDate: new Date(row.created_date),
      updatedDate: new Date(row.updated_date),
      createdBy: row.created_by,
      latestUpdatedBy: row.latest_updated_by,
    },
  };
}

export async function findAdminWithPermissionsById(
  id: string
): Promise<AdminWithAuthRecord | null> {
  const rows = await prisma.$queryRaw<AdminLookupRow[]>`
    SELECT
      a.id,
      a.name,
      a.email,
      a.password_hash,
      a.role::text AS role,
      a.is_active,
      a.created_date,
      a.updated_date,
      a.created_by,
      a.latest_updated_by,
      COALESCE(
        array_agg(ap.permission) FILTER (WHERE ap.permission IS NOT NULL),
        ARRAY[]::text[]
      ) AS permissions
    FROM admins a
    LEFT JOIN admin_permissions ap ON ap.admin_id = a.id
    WHERE a.id = ${id}::uuid
    GROUP BY a.id
  `;

  return rows[0] ? mapAdminRow(rows[0]) : null;
}

export async function findAdminWithPermissionsByEmail(
  email: string
): Promise<AdminWithAuthRecord | null> {
  const rows = await prisma.$queryRaw<AdminLookupRow[]>`
    SELECT
      a.id,
      a.name,
      a.email,
      a.password_hash,
      a.role::text AS role,
      a.is_active,
      a.created_date,
      a.updated_date,
      a.created_by,
      a.latest_updated_by,
      COALESCE(
        array_agg(ap.permission) FILTER (WHERE ap.permission IS NOT NULL),
        ARRAY[]::text[]
      ) AS permissions
    FROM admins a
    LEFT JOIN admin_permissions ap ON ap.admin_id = a.id
    WHERE a.email = ${email}
    GROUP BY a.id
  `;

  return rows[0] ? mapAdminRow(rows[0]) : null;
}

export function serializeCachedAdminRecord(record: CachedAdminRecord) {
  return {
    id: record.id,
    name: record.name,
    email: record.email,
    role: record.role,
    isActive: record.isActive,
    permissions: record.permissions,
    created_date: record.createdDate.toISOString(),
    updated_date: record.updatedDate.toISOString(),
    created_by: record.createdBy,
    latest_updated_by: record.latestUpdatedBy,
  };
}
