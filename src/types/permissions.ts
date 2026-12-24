export const ALL_PERMISSIONS = [
  "dashboard.view",
  "companies.view",
  "companies.create",
  "companies.edit",
  "companies.delete",
  "company_owners.manage",
  "company_additional_data.manage",
  "employees.view",
  "employees.create",
  "employees.edit",
  "employees.delete",
  "documents.view",
  "documents.upload",
  "documents.delete",
  "documents.download",
  "works.view",
  "works.create",
  "works.edit",
  "works.complete",
  "works.update_status",
  "works.delete",
  "notifications.view",
  "notifications.manage",
  "admins.view",
  "admins.create",
  "admins.edit",
  "admins.delete",
  "admins.permissions.manage",
] as const;

export type Permission = (typeof ALL_PERMISSIONS)[number];

export interface AuthenticatedAdmin {
  id: string;
  name: string;
  email: string;
  role: "SUPER_ADMIN" | "NORMAL_ADMIN";
  permissions: Permission[];
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      admin?: AuthenticatedAdmin;
    }
  }
}
