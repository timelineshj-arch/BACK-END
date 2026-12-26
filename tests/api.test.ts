import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { prisma } from "../src/config/prisma";
import { createApp } from "../src/app";
import { seedInitialSuperAdmin } from "../src/services/seed.service";
import { validateUploadedFile } from "../src/utils/fileValidation";
import { executeExpiryReminderJob } from "../src/jobs/expiryReminder.job";
import {
  addDaysToDateOnly,
  formatDateOnly,
  getTodayDateInTimezone,
} from "../src/utils/date";

let server: http.Server;
let baseUrl = "";

interface TestSession {
  cookies: Map<string, string>;
}

function createSession(): TestSession {
  return { cookies: new Map<string, string>() };
}

function updateCookiesFromResponse(
  session: TestSession,
  res: Response
): void {
  const setCookieHeaders =
    typeof res.headers.getSetCookie === "function"
      ? res.headers.getSetCookie()
      : [];
  for (const raw of setCookieHeaders) {
    const [pair] = raw.split(";");
    const eqIdx = pair.indexOf("=");
    if (eqIdx > 0) {
      const name = pair.slice(0, eqIdx).trim();
      const value = pair.slice(eqIdx + 1).trim();
      if (!value) {
        session.cookies.delete(name);
      } else {
        session.cookies.set(name, value);
      }
    }
  }
}

async function apiRequest(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    session?: TestSession;
  } = {}
) {
  const method = options.method ?? "GET";
  const headers: Record<string, string> = {
    "X-Requested-With": "XMLHttpRequest",
  };
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (options.session && options.session.cookies.size > 0) {
    const cookieStr = Array.from(options.session.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
    headers["Cookie"] = cookieStr;
    const csrf = options.session.cookies.get("tbs_csrf_token");
    if (csrf) {
      headers["X-CSRF-Token"] = csrf;
    }
  }

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (options.session) {
    updateCookiesFromResponse(options.session, res);
  }

  const json = (await res.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  return { status: res.status, json };
}

function addDaysIso(days: number): string {
  return formatDateOnly(addDaysToDateOnly(getTodayDateInTimezone(), days))!;
}

describe("Timeline Businessmen Services – Backend Integration Tests", () => {
  const superSession = createSession();
  const normalSession = createSession();
  const superEmail = process.env.INITIAL_SUPER_ADMIN_EMAIL || "admin@timelinebusinessmen.com";
  const superPassword = process.env.INITIAL_SUPER_ADMIN_PASSWORD || "TimelineAdmin@2026!";

  const createdCompanyIds: string[] = [];
  const createdAdminIds: string[] = [];

  before(async () => {
    await prisma.$connect();
    await seedInitialSuperAdmin();
    const app = createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const addr = server.address();
        if (addr && typeof addr === "object") {
          baseUrl = `http://127.0.0.1:${addr.port}/api/v1`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    // Clean up test records created during this test run
    for (const id of createdCompanyIds) {
      await prisma.notification.deleteMany({ where: { companyId: id } });
      await prisma.work.deleteMany({ where: { companyId: id } });
      await prisma.employee.deleteMany({ where: { companyId: id } });
      await prisma.company.deleteMany({ where: { id } });
    }
    for (const id of createdAdminIds) {
      await prisma.admin.deleteMany({ where: { id } });
    }
    await prisma.auditLog.deleteMany({
      where: { adminEmail: { contains: "qa-normal-admin" } },
    });

    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    await prisma.$disconnect();
  });

  it("1. Seed idempotency & Super Admin authentication + refresh rotation", async () => {
    // Running seed again must not fail or reset
    await seedInitialSuperAdmin();

    // Unauthenticated rejected
    const unauth = await apiRequest("/auth/me");
    assert.equal(unauth.status, 401);

    // Invalid login rejected
    const badLogin = await apiRequest("/auth/login", {
      method: "POST",
      body: { email: superEmail, password: "wrong-password" },
    });
    assert.equal(badLogin.status, 401);

    // Super Admin login
    const login = await apiRequest("/auth/login", {
      method: "POST",
      body: { email: superEmail, password: superPassword },
      session: superSession,
    });
    assert.equal(login.status, 200);
    assert.ok(superSession.cookies.get("tbs_access_token"));
    assert.ok(superSession.cookies.get("tbs_refresh_token"));
    assert.ok(superSession.cookies.get("tbs_csrf_token"));

    // Refresh session rotates refresh token
    const oldRefresh = superSession.cookies.get("tbs_refresh_token");
    const refresh = await apiRequest("/auth/refresh", {
      method: "POST",
      session: superSession,
    });
    assert.equal(refresh.status, 200);
    const newRefresh = superSession.cookies.get("tbs_refresh_token");
    assert.notEqual(oldRefresh, newRefresh);
  });

  it("2. Normal Admin creation, granular RBAC, and deactivation rejection", async () => {
    const normalEmail = `qa-normal-admin-${Date.now()}@timelinebusinessmen.com`;
    const createAdminRes = await apiRequest("/admins", {
      method: "POST",
      session: superSession,
      body: {
        name: "QA Normal Admin",
        email: normalEmail,
        password: "Password@123",
        confirmPassword: "Password@123",
        permissions: [
          "dashboard.view",
          "works.view",
          "works.create",
          "works.edit",
          "works.complete",
          "works.update_status",
        ],
      },
    });
    assert.equal(createAdminRes.status, 201);
    const adminData = createAdminRes.json?.data as { id: string; email: string };
    createdAdminIds.push(adminData.id);

    // Normal Admin login
    const normalLogin = await apiRequest("/auth/login", {
      method: "POST",
      session: normalSession,
      body: { email: normalEmail, password: "Password@123" },
    });
    assert.equal(normalLogin.status, 200);

    // Normal Admin CANNOT access Admin Management
    const forbiddenAdmins = await apiRequest("/admins", {
      session: normalSession,
    });
    assert.equal(forbiddenAdmins.status, 403);

    // Normal Admin CANNOT create companies (lacks companies.create)
    const forbiddenCompany = await apiRequest("/companies", {
      method: "POST",
      session: normalSession,
      body: { name: "Unauthorized Co" },
    });
    assert.equal(forbiddenCompany.status, 403);

    // Dashboard scopes visibility to authorized modules only
    const dashSummary = await apiRequest("/dashboard/summary", {
      session: normalSession,
    });
    assert.equal(dashSummary.status, 200);
    const dashData = dashSummary.json?.data as {
      visibility: { companies: boolean; works: boolean };
      counts: { totalCompanies: number | null; totalWorks: number | null };
    };
    assert.equal(dashData.visibility.companies, false);
    assert.equal(dashData.counts.totalCompanies, null);
    assert.equal(dashData.visibility.works, true);
    assert.notEqual(dashData.counts.totalWorks, null);

    // Deactivate normal admin -> future API requests & login rejected
    const deactivate = await apiRequest(`/admins/${adminData.id}/status`, {
      method: "PATCH",
      session: superSession,
      body: { isActive: false },
    });
    assert.equal(deactivate.status, 200);

    const rejectedMe = await apiRequest("/auth/me", { session: normalSession });
    assert.equal(rejectedMe.status, 401);

    const rejectedLogin = await apiRequest("/auth/login", {
      method: "POST",
      body: { email: normalEmail, password: "Password@123" },
    });
    assert.equal(rejectedLogin.status, 401);

    // Reactivate for subsequent Work Tracker tests
    const reactivate = await apiRequest(`/admins/${adminData.id}/status`, {
      method: "PATCH",
      session: superSession,
      body: { isActive: true },
    });
    assert.equal(reactivate.status, 200);
    await apiRequest("/auth/login", {
      method: "POST",
      session: normalSession,
      body: { email: normalEmail, password: "Password@123" },
    });
  });

  it("3. Companies, Owners, Additional Fields, Employees & backend-managed audit fields", async () => {
    const companyRes = await apiRequest("/companies", {
      method: "POST",
      session: superSession,
      body: {
        name: "QA Horizon Trading LLC",
        email: "info@qahorizon.ae",
        phone: "+971500001111",
        tradeLicenceDate: addDaysIso(7),
        establishmentCardDate: addDaysIso(30),
        tenancyDate: addDaysIso(-2),
        created_by: "spoofed@attacker.com",
        owners: [
          { name: "Ali Hassan", phone: "+971501112222", emiratesId: "784-1990-1234567-1" },
        ],
        additionalFields: [
          {
            title: "Challan Pass",
            username: "admin123",
            password: "SuperSecretPortalPassword!1",
          },
        ],
      },
    });
    assert.equal(companyRes.status, 201);
    const company = companyRes.json?.data as {
      id: string;
      created_by: string;
      latest_updated_by: string;
      created_date: string;
      updated_date: string;
    };
    createdCompanyIds.push(company.id);

    // Verify spoofed created_by was ignored and token email was recorded
    assert.equal(company.created_by, superEmail);
    assert.equal(company.latest_updated_by, superEmail);
    assert.ok(company.created_date);

    // Create Employee under Company
    const empRes = await apiRequest(`/companies/${company.id}/employees`, {
      method: "POST",
      session: superSession,
      body: {
        name: "Tariq Mansoor",
        email: "tariq@qahorizon.ae",
        expiryDate: addDaysIso(4),
      },
    });
    assert.equal(empRes.status, 201);
    const emp = empRes.json?.data as { id: string; created_by: string };
    assert.equal(emp.created_by, superEmail);

    // Verify E-Channel dates-only update works without requiring any document upload
    const eChannelRes = await apiRequest(
      `/companies/${company.id}/e-channel-dates`,
      {
        method: "PATCH",
        session: superSession,
        body: {
          issueDate: addDaysIso(-30),
          expiryDate: addDaysIso(14),
        },
      }
    );
    assert.equal(eChannelRes.status, 200);
    const eChannelData = eChannelRes.json?.data as {
      company: { eChannelIssueDate: string | null; eChannelDate: string | null };
      document: null;
    };
    assert.equal(eChannelData.company.eChannelIssueDate, addDaysIso(-30));
    assert.equal(eChannelData.company.eChannelDate, addDaysIso(14));
    assert.equal(eChannelData.document, null);

    // Ensure async expiry notifications are synced before checking summary alerts
    await executeExpiryReminderJob("test-runner");

    // Verify Company details summary, encrypted credentials (masked by default + reveal), & expiry notifications
    const detailsRes = await apiRequest(`/companies/${company.id}`, {
      session: superSession,
    });
    assert.equal(detailsRes.status, 200);
    const details = detailsRes.json?.data as {
      owners: Array<{ id: string }>;
      additionalFields: Array<{
        id: string;
        title: string;
        username: string;
        hasPassword: boolean;
        maskedPassword: string;
        password?: string;
        passwordEncrypted?: string;
      }>;
      ownedDocumentStatus: Array<{ category: string }>;
      summary: { totalEmployees: number; activeAlerts: number };
    };
    assert.equal(details.owners.length, 1);
    assert.equal(details.additionalFields.length, 1);
    assert.equal(details.additionalFields[0].title, "Challan Pass");
    assert.equal(details.additionalFields[0].username, "admin123");
    assert.equal(details.additionalFields[0].hasPassword, true);
    assert.equal(details.additionalFields[0].maskedPassword, "••••••••");
    assert.equal(details.additionalFields[0].password, undefined);
    assert.equal(details.additionalFields[0].passwordEncrypted, undefined);
    assert.deepEqual(
      details.ownedDocumentStatus.map((s) => s.category),
      ["EMIRATES_ID_COPY", "PASSPORT_COPY"]
    );

    const revealRes = await apiRequest(
      `/companies/${company.id}/additional-fields/${details.additionalFields[0].id}/reveal`,
      { session: superSession }
    );
    assert.equal(revealRes.status, 200);
    assert.equal(
      (revealRes.json?.data as { password: string }).password,
      "SuperSecretPortalPassword!1"
    );

    assert.equal(details.summary.totalEmployees, 1);
    assert.ok(details.summary.activeAlerts >= 3);
  });

  it("4. Work Tracker rules, completion dependency, status locks, history & migration", async () => {
    const companyId = createdCompanyIds[0];
    assert.ok(companyId);

    // Create work as Normal Admin with required title and description
    const createWorkRes = await apiRequest("/works", {
      method: "POST",
      session: normalSession,
      body: {
        companyId,
        title: "Trade Licence Renewal Submission",
        description:
          "Prepare trade licence renewal documents, verify tenancy, and submit portal fees.",
        todoDate: addDaysIso(0),
      },
    });
    assert.equal(createWorkRes.status, 201);
    const work = createWorkRes.json?.data as {
      id: string;
      title: string | null;
      description: string;
      completionStatus: string;
      status: string;
      created_by: string;
      completed_by: string | null;
    };
    assert.equal(work.title, "Trade Licence Renewal Submission");
    assert.equal(
      work.description,
      "Prepare trade licence renewal documents, verify tenancy, and submit portal fees."
    );
    assert.equal(work.completionStatus, "pending");
    assert.equal(work.status, "under_process");
    assert.equal(work.completed_by, null);
    assert.ok(work.created_by.includes("qa-normal-admin"));

    // Edit title only -> description stays intact and TITLE_UPDATED is recorded
    const titleEditRes = await apiRequest(`/works/${work.id}`, {
      method: "PUT",
      session: superSession,
      body: {
        companyId,
        title: "Trade Licence Renewal – Urgent",
        description: work.description,
        todoDate: addDaysIso(0),
      },
    });
    assert.equal(titleEditRes.status, 200);
    const titleEdited = titleEditRes.json?.data as {
      title: string;
      description: string;
    };
    assert.equal(titleEdited.title, "Trade Licence Renewal – Urgent");
    assert.equal(titleEdited.description, work.description);

    // Edit description only -> title stays intact and DESCRIPTION_UPDATED is recorded
    const descEditRes = await apiRequest(`/works/${work.id}`, {
      method: "PUT",
      session: normalSession,
      body: {
        companyId,
        title: titleEdited.title,
        description: "Updated detailed instructions for licence renewal.",
        todoDate: addDaysIso(0),
      },
    });
    assert.equal(descEditRes.status, 200);
    const descEdited = descEditRes.json?.data as {
      title: string;
      description: string;
    };
    assert.equal(descEdited.title, "Trade Licence Renewal – Urgent");
    assert.equal(
      descEdited.description,
      "Updated detailed instructions for licence renewal."
    );

    // Pending work CANNOT change status
    const blockedStatus = await apiRequest(`/works/${work.id}/status`, {
      method: "PATCH",
      session: normalSession,
      body: { status: "approved" },
    });
    assert.equal(blockedStatus.status, 400);

    // Mark work complete -> status remains under_process, completed_by recorded
    const completeRes = await apiRequest(`/works/${work.id}/complete`, {
      method: "POST",
      session: normalSession,
    });
    assert.equal(completeRes.status, 200);
    const completedWork = completeRes.json?.data as {
      completionStatus: string;
      status: string;
      completed_by: string;
    };
    assert.equal(completedWork.completionStatus, "complete");
    assert.equal(completedWork.status, "under_process");
    assert.ok(completedWork.completed_by.includes("qa-normal-admin"));

    // Transition: under_process -> returned_to_modify
    const modRes = await apiRequest(`/works/${work.id}/status`, {
      method: "PATCH",
      session: normalSession,
      body: { status: "returned_to_modify" },
    });
    assert.equal(modRes.status, 200);

    // Cannot move returned_to_modify -> under_process
    const invalidBack = await apiRequest(`/works/${work.id}/status`, {
      method: "PATCH",
      session: normalSession,
      body: { status: "under_process" },
    });
    assert.equal(invalidBack.status, 400);

    // Transition: returned_to_modify -> approved (terminal)
    const approveRes = await apiRequest(`/works/${work.id}/status`, {
      method: "PATCH",
      session: superSession,
      body: { status: "approved" },
    });
    assert.equal(approveRes.status, 200);
    const approvedWork = approveRes.json?.data as {
      status: string;
      latest_updated_by: string;
    };
    assert.equal(approvedWork.status, "approved");
    assert.equal(approvedWork.latest_updated_by, superEmail);

    // Approved work is permanently locked
    const lockedRes = await apiRequest(`/works/${work.id}/status`, {
      method: "PATCH",
      session: superSession,
      body: { status: "rejected" },
    });
    assert.equal(lockedRes.status, 400);

    // Work details & history contain descending timeline entries with accurate authenticated actor emails
    const workDetailsRes = await apiRequest(`/works/${work.id}`, {
      session: superSession,
    });
    assert.equal(workDetailsRes.status, 200);
    const workDetails = workDetailsRes.json?.data as {
      title: string;
      description: string;
      history: Array<{
        action: string;
        actionDescription: string;
        performedByEmail: string;
        created_date: string;
      }>;
    };
    assert.equal(workDetails.title, "Trade Licence Renewal – Urgent");
    const detailActions = workDetails.history.map((h) => h.action);
    assert.ok(detailActions.includes("CREATED"));
    assert.ok(detailActions.includes("TITLE_UPDATED"));
    assert.ok(detailActions.includes("DESCRIPTION_UPDATED"));
    assert.ok(detailActions.includes("COMPLETED"));
    assert.ok(detailActions.includes("STATUS_CHANGED"));
    // Verify descending chronological order (newest at top, CREATED at bottom)
    assert.equal(detailActions[0], "STATUS_CHANGED");
    assert.equal(detailActions[detailActions.length - 1], "CREATED");
    const titleUpdateEntry = workDetails.history.find(
      (h) => h.action === "TITLE_UPDATED"
    );
    assert.equal(titleUpdateEntry?.performedByEmail, superEmail);
    assert.equal(titleUpdateEntry?.actionDescription, "Updated work title.");
    const descUpdateEntry = workDetails.history.find(
      (h) => h.action === "DESCRIPTION_UPDATED"
    );
    assert.ok(descUpdateEntry?.performedByEmail.includes("qa-normal-admin"));
    assert.equal(
      descUpdateEntry?.actionDescription,
      "Updated work description."
    );

    const historyRes = await apiRequest(`/works/${work.id}/history`, {
      session: superSession,
    });
    assert.equal(historyRes.status, 200);
    const history = historyRes.json?.data as Array<{ action: string }>;
    const actions = history.map((h) => h.action);
    assert.ok(actions.includes("CREATED"));
    assert.ok(actions.includes("COMPLETED"));
    assert.ok(actions.includes("STATUS_CHANGED"));

    // LocalStorage safe migration (idempotent)
    const legacyId = `legacy-${Date.now()}`;
    const migrate1 = await apiRequest("/works/migrate-local", {
      method: "POST",
      session: normalSession,
      body: {
        works: [
          {
            id: legacyId,
            companyName: "QA Horizon Trading LLC",
            description: "Migrated local work item",
            todoDate: "2026-12-20",
            completionStatus: "complete",
            status: "returned_to_modify",
          },
        ],
      },
    });
    assert.equal(migrate1.status, 200);
    assert.equal(
      (migrate1.json?.data as { importedCount: number }).importedCount,
      1
    );

    // Second migration skips already-imported ID
    const migrate2 = await apiRequest("/works/migrate-local", {
      method: "POST",
      session: normalSession,
      body: {
        works: [
          {
            id: legacyId,
            companyName: "QA Horizon Trading LLC",
            description: "Migrated local work item",
            todoDate: "2026-12-20",
            completionStatus: "complete",
            status: "returned_to_modify",
          },
        ],
      },
    });
    assert.equal(migrate2.status, 200);
    assert.equal(
      (migrate2.json?.data as { skippedCount: number }).skippedCount,
      1
    );
  });

  it("5. Expiry cron deduplication & document file signature validation", async () => {
    const companyId = createdCompanyIds[0];
    const beforeCount = await prisma.notification.count({
      where: { companyId, status: "ACTIVE" },
    });

    // Running cron again must not duplicate existing alerts
    await executeExpiryReminderJob("test-runner");
    const afterCount = await prisma.notification.count({
      where: { companyId, status: "ACTIVE" },
    });
    assert.equal(afterCount, beforeCount);

    // Verify 4-day expiry alert records exact daysRemaining = 4 matching message
    const empAlerts = await prisma.notification.findMany({
      where: { companyId, entityType: "EMPLOYEE", status: "ACTIVE" },
    });
    assert.ok(empAlerts.length >= 1);
    assert.equal(empAlerts[0].daysRemaining, 4);
    assert.match(empAlerts[0].title, /4 days/);

    // Verify Work Tracker returns incomplete (pending) before complete within each day
    const todayPendingWork = await apiRequest("/works", {
      method: "POST",
      session: superSession,
      body: {
        companyId,
        title: "Incomplete Today Work",
        description: "Incomplete Today Work Details",
        todoDate: addDaysIso(0),
      },
    });
    assert.equal(todayPendingWork.status, 201);

    const worksListRes = await apiRequest(
      `/works?viewMode=all&companyId=${companyId}`,
      { session: superSession }
    );
    assert.equal(worksListRes.status, 200);
    const listedWorks = worksListRes.json?.data as Array<{
      todoDate: string;
      completionStatus: string;
    }>;
    const todayItems = listedWorks.filter((w) => w.todoDate === addDaysIso(0));
    assert.ok(todayItems.length >= 2);
    assert.equal(todayItems[0].completionStatus, "pending");
    assert.equal(todayItems[todayItems.length - 1].completionStatus, "complete");

    // Verify /works/sections splits Today, Upcoming (ASC), and Previous (DESC) with exact exclusivity
    const [future3, future1, past1, past3] = await Promise.all([
      apiRequest("/works", {
        method: "POST",
        session: superSession,
        body: {
          companyId,
          title: "QA Future +3",
          description: "QA Future +3 Details",
          todoDate: addDaysIso(3),
        },
      }),
      apiRequest("/works", {
        method: "POST",
        session: superSession,
        body: {
          companyId,
          title: "QA Future +1",
          description: "QA Future +1 Details",
          todoDate: addDaysIso(1),
        },
      }),
      apiRequest("/works", {
        method: "POST",
        session: superSession,
        body: {
          companyId,
          title: "QA Past -1",
          description: "QA Past -1 Details",
          todoDate: addDaysIso(-1),
        },
      }),
      apiRequest("/works", {
        method: "POST",
        session: superSession,
        body: {
          companyId,
          title: "QA Past -3",
          description: "QA Past -3 Details",
          todoDate: addDaysIso(-3),
        },
      }),
    ]);
    assert.equal(future3.status, 201);
    assert.equal(future1.status, 201);
    assert.equal(past1.status, 201);
    assert.equal(past3.status, 201);

    const sectionsRes = await apiRequest(
      `/works/sections?companyId=${companyId}`,
      { session: superSession }
    );
    assert.equal(sectionsRes.status, 200);
    const sectionsData = sectionsRes.json?.data as {
      referenceDate: string;
      today: { items: Array<{ todoDate: string }>; total: number };
      upcoming: { items: Array<{ todoDate: string }>; total: number };
      previous: { items: Array<{ todoDate: string }>; total: number };
    };
    assert.equal(sectionsData.referenceDate, addDaysIso(0));
    assert.ok(sectionsData.today.items.every((w) => w.todoDate === addDaysIso(0)));
    assert.equal(sectionsData.upcoming.total, 2);
    assert.deepEqual(
      sectionsData.upcoming.items.map((w) => w.todoDate),
      [addDaysIso(1), addDaysIso(3)]
    );
    assert.equal(sectionsData.previous.total, 3);
    assert.deepEqual(
      sectionsData.previous.items.map((w) => w.todoDate),
      [addDaysIso(-1), addDaysIso(-3), "2026-12-20"]
    );

    // Valid PNG magic bytes pass
    const validPng = {
      originalname: "emirates-id.png",
      mimetype: "image/png",
      size: 16,
      buffer: Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00,
      ]),
    } as Express.Multer.File;
    const pngInfo = validateUploadedFile(validPng);
    assert.equal(pngInfo.resourceType, "IMAGE");

    // Valid PDF magic bytes pass
    const validPdf = {
      originalname: "licence.pdf",
      mimetype: "application/pdf",
      size: 16,
      buffer: Buffer.from("%PDF-1.7\n"),
    } as Express.Multer.File;
    const pdfInfo = validateUploadedFile(validPdf);
    assert.equal(pdfInfo.resourceType, "RAW");

    // Reject disguised HTML/executable/fake DOCX
    assert.throws(() =>
      validateUploadedFile({
        originalname: "malware.exe",
        mimetype: "application/octet-stream",
        size: 10,
        buffer: Buffer.from("MZ"),
      } as Express.Multer.File)
    );
    assert.throws(() =>
      validateUploadedFile({
        originalname: "fake.png",
        mimetype: "image/png",
        size: 12,
        buffer: Buffer.from("<script>alert(1)</script>"),
      } as Express.Multer.File)
    );
    assert.throws(() =>
      validateUploadedFile({
        originalname: "fake.docx",
        mimetype:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        size: 12,
        buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]),
      } as Express.Multer.File)
    );
  });
});
