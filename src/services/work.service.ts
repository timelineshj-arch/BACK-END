import { CompletionStatus, Prisma, WorkStatus } from "@prisma/client";
import { prisma } from "../config/prisma";
import { BadRequestError, NotFoundError } from "../utils/errors";
import {
  formatDateOnly,
  getTodayDateInTimezone,
  parseDateOnly,
} from "../utils/date";
import { recordAuditLog } from "../utils/audit";
import {
  deriveWorkHistoryDescription,
  serializeWork,
  serializeWorkHistory,
} from "../utils/serializers";

const WORK_STATUS_LABELS: Record<WorkStatus, string> = {
  under_process: "Under Process",
  returned_to_modify: "Returned to Modify",
  rejected: "Rejected",
  approved: "Approved",
};

const ALLOWED_STATUS_TRANSITIONS: Record<WorkStatus, readonly WorkStatus[]> = {
  under_process: ["returned_to_modify", "approved", "rejected"],
  returned_to_modify: ["approved", "rejected"],
  approved: [],
  rejected: [],
};

export function canTransitionWorkStatus(
  currentStatus: WorkStatus,
  nextStatus: WorkStatus,
  completionStatus: CompletionStatus
): boolean {
  if (completionStatus !== "complete") {
    return false;
  }
  return ALLOWED_STATUS_TRANSITIONS[currentStatus].includes(nextStatus);
}

export async function listWorks(params: {
  viewMode: "today" | "date" | "all";
  selectedDate?: string;
  search?: string;
  companyId?: string;
  dateFilter?: string;
  completionStatus?: CompletionStatus | "";
  status?: WorkStatus | "";
  page: number;
  limit: number;
}) {
  const sqlFilters: Prisma.Sql[] = [
    Prisma.sql`w.is_deleted = false`,
    Prisma.sql`(w.company_id IS NULL OR c.is_deleted = false)`,
  ];

  const effectiveDate = params.dateFilter
    ? parseDateOnly(params.dateFilter)
    : params.viewMode === "today"
      ? parseDateOnly(getTodayDateInTimezone())
      : params.viewMode === "date" && params.selectedDate
        ? parseDateOnly(params.selectedDate)
        : null;

  if (effectiveDate) {
    sqlFilters.push(Prisma.sql`w.todo_date = ${effectiveDate}`);
  }

  if (params.companyId) {
    sqlFilters.push(Prisma.sql`w.company_id = ${params.companyId}::uuid`);
  }

  if (params.completionStatus) {
    sqlFilters.push(
      Prisma.sql`w.completion_status::text = ${params.completionStatus}`
    );
  }

  if (params.status) {
    sqlFilters.push(Prisma.sql`w.status::text = ${params.status}`);
  }

  if (params.search?.trim()) {
    const qPattern = `%${params.search.trim()}%`;
    sqlFilters.push(
      Prisma.sql`(COALESCE(w.title, '') ILIKE ${qPattern} OR w.description ILIKE ${qPattern} OR COALESCE(c.name, w.custom_company_name, '') ILIKE ${qPattern})`
    );
  }

  const whereSql = Prisma.join(sqlFilters, " AND ");
  const skip = (params.page - 1) * params.limit;

  interface WorkListRow {
    id: string;
    legacy_client_id: string | null;
    company_id: string | null;
    custom_company_name: string | null;
    company_name: string;
    title: string | null;
    description: string;
    todo_date: Date;
    completion_status: CompletionStatus;
    status: WorkStatus;
    completed_at: Date | null;
    completed_by: string | null;
    created_date: Date;
    updated_date: Date;
    created_by: string;
    latest_updated_by: string;
    total_count: number;
  }

  const rows = await prisma.$queryRaw<WorkListRow[]>`
    SELECT
      w.id,
      w.legacy_client_id,
      w.company_id,
      w.custom_company_name,
      COALESCE(c.name, w.custom_company_name, '') AS company_name,
      w.title,
      w.description,
      w.todo_date,
      w.completion_status::text AS completion_status,
      w.status::text AS status,
      w.completed_at,
      w.completed_by,
      w.created_date,
      w.updated_date,
      w.created_by,
      w.latest_updated_by,
      COUNT(*) OVER()::int AS total_count
    FROM works w
    LEFT JOIN companies c ON c.id = w.company_id
    WHERE ${whereSql}
    ORDER BY w.todo_date DESC, w.completion_status ASC, w.created_date DESC, w.id DESC
    LIMIT ${params.limit}
    OFFSET ${skip}
  `;

  const total = Number(rows[0]?.total_count ?? 0);

  return {
    items: rows.map((w) => ({
      id: w.id,
      legacyClientId: w.legacy_client_id ?? null,
      companyId: w.company_id ?? null,
      customCompanyName: w.custom_company_name ?? null,
      companyName: w.company_name,
      title: w.title ?? null,
      description: w.description,
      todoDate: formatDateOnly(w.todo_date)!,
      completionStatus: w.completion_status,
      status: w.status,
      completedAt: w.completed_at ? new Date(w.completed_at).toISOString() : null,
      completed_by: w.completed_by ?? null,
      created_date: new Date(w.created_date).toISOString(),
      updated_date: new Date(w.updated_date).toISOString(),
      created_by: w.created_by,
      latest_updated_by: w.latest_updated_by,
    })),
    meta: {
      page: params.page,
      limit: params.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / params.limit)),
    },
  };
}

export async function listWorksSections(params: {
  search?: string;
  companyId?: string;
  completionStatus?: CompletionStatus | "";
  status?: WorkStatus | "";
  todayLimit: number;
  upcomingLimit: number;
  previousLimit: number;
}) {
  const referenceDateStr = getTodayDateInTimezone();
  const referenceDate = parseDateOnly(referenceDateStr);

  const sqlFilters: Prisma.Sql[] = [
    Prisma.sql`w.is_deleted = false`,
    Prisma.sql`(w.company_id IS NULL OR c.is_deleted = false)`,
  ];

  if (params.companyId) {
    sqlFilters.push(Prisma.sql`w.company_id = ${params.companyId}::uuid`);
  }

  if (params.completionStatus) {
    sqlFilters.push(
      Prisma.sql`w.completion_status::text = ${params.completionStatus}`
    );
  }

  if (params.status) {
    sqlFilters.push(Prisma.sql`w.status::text = ${params.status}`);
  }

  if (params.search?.trim()) {
    const qPattern = `%${params.search.trim()}%`;
    sqlFilters.push(
      Prisma.sql`(COALESCE(w.title, '') ILIKE ${qPattern} OR w.description ILIKE ${qPattern} OR COALESCE(c.name, w.custom_company_name, '') ILIKE ${qPattern})`
    );
  }

  const whereSql = Prisma.join(sqlFilters, " AND ");

  interface SerializedWorkJson {
    id: string;
    legacyClientId: string | null;
    companyId: string | null;
    customCompanyName: string | null;
    companyName: string;
    title: string | null;
    description: string;
    todoDate: string;
    completionStatus: CompletionStatus;
    status: WorkStatus;
    completedAt: string | null;
    completed_by: string | null;
    created_date: string;
    updated_date: string;
    created_by: string;
    latest_updated_by: string;
  }

  interface WorksSectionsRow {
    today_total: number;
    upcoming_total: number;
    previous_total: number;
    today_items: SerializedWorkJson[];
    upcoming_items: SerializedWorkJson[];
    previous_items: SerializedWorkJson[];
  }

  const rows = await prisma.$queryRaw<WorksSectionsRow[]>`
    WITH filtered AS (
      SELECT
        w.id,
        w.legacy_client_id AS "legacyClientId",
        w.company_id AS "companyId",
        w.custom_company_name AS "customCompanyName",
        COALESCE(c.name, w.custom_company_name, '') AS "companyName",
        w.title,
        w.description,
        w.todo_date AS raw_todo_date,
        to_char(w.todo_date, 'YYYY-MM-DD') AS "todoDate",
        w.completion_status::text AS "completionStatus",
        w.status::text AS status,
        CASE WHEN w.completed_at IS NOT NULL THEN to_char(w.completed_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ELSE NULL END AS "completedAt",
        w.completed_by,
        w.created_date AS raw_created_date,
        to_char(w.created_date, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_date,
        to_char(w.updated_date, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_date,
        w.created_by,
        w.latest_updated_by
      FROM works w
      LEFT JOIN companies c ON c.id = w.company_id
      WHERE ${whereSql}
    )
    SELECT
      (SELECT COUNT(*)::int FROM filtered WHERE raw_todo_date = ${referenceDate}) AS today_total,
      (SELECT COUNT(*)::int FROM filtered WHERE raw_todo_date > ${referenceDate}) AS upcoming_total,
      (SELECT COUNT(*)::int FROM filtered WHERE raw_todo_date < ${referenceDate}) AS previous_total,
      COALESCE((
        SELECT json_agg(t) FROM (
          SELECT id, "legacyClientId", "companyId", "customCompanyName", "companyName", title, description, "todoDate", "completionStatus", status, "completedAt", completed_by, created_date, updated_date, created_by, latest_updated_by
          FROM filtered
          WHERE raw_todo_date = ${referenceDate}
          ORDER BY "completionStatus" ASC, raw_created_date DESC, id DESC
          LIMIT ${params.todayLimit}
        ) t
      ), '[]'::json) AS today_items,
      COALESCE((
        SELECT json_agg(u) FROM (
          SELECT id, "legacyClientId", "companyId", "customCompanyName", "companyName", title, description, "todoDate", "completionStatus", status, "completedAt", completed_by, created_date, updated_date, created_by, latest_updated_by
          FROM filtered
          WHERE raw_todo_date > ${referenceDate}
          ORDER BY raw_todo_date ASC, "completionStatus" ASC, raw_created_date DESC, id DESC
          LIMIT ${params.upcomingLimit}
        ) u
      ), '[]'::json) AS upcoming_items,
      COALESCE((
        SELECT json_agg(p) FROM (
          SELECT id, "legacyClientId", "companyId", "customCompanyName", "companyName", title, description, "todoDate", "completionStatus", status, "completedAt", completed_by, created_date, updated_date, created_by, latest_updated_by
          FROM filtered
          WHERE raw_todo_date < ${referenceDate}
          ORDER BY raw_todo_date DESC, "completionStatus" ASC, raw_created_date DESC, id DESC
          LIMIT ${params.previousLimit}
        ) p
      ), '[]'::json) AS previous_items
  `;

  const row = rows[0];
  return {
    referenceDate: referenceDateStr,
    today: {
      items: Array.isArray(row?.today_items) ? row.today_items : [],
      total: Number(row?.today_total ?? 0),
    },
    upcoming: {
      items: Array.isArray(row?.upcoming_items) ? row.upcoming_items : [],
      total: Number(row?.upcoming_total ?? 0),
    },
    previous: {
      items: Array.isArray(row?.previous_items) ? row.previous_items : [],
      total: Number(row?.previous_total ?? 0),
    },
  };
}

export async function getWorkById(workId: string) {
  interface WorkDetailRow {
    id: string;
    legacy_client_id: string | null;
    company_id: string | null;
    custom_company_name: string | null;
    company_name: string;
    title: string | null;
    description: string;
    todo_date: Date;
    completion_status: CompletionStatus;
    status: WorkStatus;
    completed_at: Date | null;
    completed_by: string | null;
    created_date: Date;
    updated_date: Date;
    created_by: string;
    latest_updated_by: string;
    history: Array<{
      id: string;
      workId: string;
      action: string;
      actionDescription: string | null;
      oldValues: Record<string, unknown> | null;
      newValues: Record<string, unknown> | null;
      performedByAdminId: string | null;
      performedByEmail: string;
      created_date: string;
      updated_date: string;
      created_by: string;
      latest_updated_by: string;
    }>;
  }

  const rows = await prisma.$queryRaw<WorkDetailRow[]>`
    SELECT
      w.id,
      w.legacy_client_id,
      w.company_id,
      w.custom_company_name,
      COALESCE(c.name, w.custom_company_name, '') AS company_name,
      w.title,
      w.description,
      w.todo_date,
      w.completion_status::text AS completion_status,
      w.status::text AS status,
      w.completed_at,
      w.completed_by,
      w.created_date,
      w.updated_date,
      w.created_by,
      w.latest_updated_by,
      COALESCE((
        SELECT json_agg(
          json_build_object(
            'id', h.id,
            'workId', h.work_id,
            'action', h.action::text,
            'actionDescription', h.action_description,
            'oldValues', h.old_values,
            'newValues', h.new_values,
            'performedByAdminId', h.performed_by_admin_id,
            'performedByEmail', h.performed_by_email,
            'created_date', to_char(h.created_date, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'updated_date', to_char(h.updated_date, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'created_by', h.created_by,
            'latest_updated_by', h.latest_updated_by
          )
          ORDER BY h.created_date DESC, h.id DESC
        )
        FROM work_histories h
        WHERE h.work_id = w.id
      ), '[]'::json) AS history
    FROM works w
    LEFT JOIN companies c ON c.id = w.company_id
    WHERE w.id = ${workId}::uuid
      AND w.is_deleted = false
      AND (w.company_id IS NULL OR c.is_deleted = false)
    LIMIT 1
  `;

  const row = rows[0];
  if (!row) {
    throw new NotFoundError("Work not found");
  }

  const rawHistory = Array.isArray(row.history) ? row.history : [];

  return {
    id: row.id,
    legacyClientId: row.legacy_client_id ?? null,
    companyId: row.company_id ?? null,
    customCompanyName: row.custom_company_name ?? null,
    companyName: row.company_name,
    title: row.title ?? null,
    description: row.description,
    todoDate: formatDateOnly(row.todo_date)!,
    completionStatus: row.completion_status,
    status: row.status,
    completedAt: row.completed_at
      ? new Date(row.completed_at).toISOString()
      : null,
    completed_by: row.completed_by ?? null,
    created_date: new Date(row.created_date).toISOString(),
    updated_date: new Date(row.updated_date).toISOString(),
    created_by: row.created_by,
    latest_updated_by: row.latest_updated_by,
    history: rawHistory.map((item) => ({
      ...item,
      actionDescription: deriveWorkHistoryDescription(item),
    })),
  };
}

async function resolveWorkCompanyTarget(data: {
  companyId?: string | null;
  customCompanyName?: string | null;
}): Promise<{
  companyId: string | null;
  customCompanyName: string | null;
  companyName: string;
}> {
  const cid = (data.companyId ?? "").trim();
  if (cid) {
    const company = await prisma.company.findFirst({
      where: { id: cid, isDeleted: false },
      select: { id: true, name: true },
    });
    if (!company) {
      throw new NotFoundError(
        "Company not found. Please add the company in Company Management first."
      );
    }
    return {
      companyId: company.id,
      customCompanyName: null,
      companyName: company.name,
    };
  }

  const customName = (data.customCompanyName ?? "").trim();
  if (!customName) {
    throw new BadRequestError(
      "Please select a registered company or enter a company/individual name."
    );
  }
  return {
    companyId: null,
    customCompanyName: customName,
    companyName: customName,
  };
}

export async function createWork(
  actor: { id: string; email: string },
  data: {
    companyId?: string | null;
    customCompanyName?: string | null;
    title: string;
    description: string;
    todoDate: string;
  },
  ipAddress?: string
) {
  const target = await resolveWorkCompanyTarget(data);

  const todoDate = parseDateOnly(data.todoDate);
  const title = data.title.trim();
  const description = data.description.trim();

  const created = await prisma.$transaction(async (tx) => {
    const work = await tx.work.create({
      data: {
        companyId: target.companyId,
        customCompanyName: target.customCompanyName,
        title,
        description,
        todoDate,
        completionStatus: "pending",
        status: "under_process",
        completedAt: null,
        completedBy: null,
        createdBy: actor.email,
        latestUpdatedBy: actor.email,
      },
      include: { company: { select: { id: true, name: true } } },
    });

    await Promise.all([
      tx.workHistory.create({
        data: {
          workId: work.id,
          action: "CREATED",
          actionDescription: "Created work.",
          newValues: {
            title: work.title,
            description: work.description,
            companyId: target.companyId,
            customCompanyName: target.customCompanyName,
            companyName: target.companyName,
            todoDate: data.todoDate,
            completionStatus: work.completionStatus,
            status: work.status,
          },
          performedByAdminId: actor.id,
          performedByEmail: actor.email,
          createdBy: actor.email,
          latestUpdatedBy: actor.email,
        },
      }),
      recordAuditLog(
        {
          adminId: actor.id,
          adminEmail: actor.email,
          action: "WORK_CREATED",
          entityType: "Work",
          entityId: work.id,
          newValues: {
            title: work.title,
            companyId: target.companyId,
            customCompanyName: target.customCompanyName,
            companyName: target.companyName,
            todoDate: data.todoDate,
          },
          ipAddress,
        },
        tx
      ),
    ]);

    return work;
  });

  return serializeWork(created);
}

export async function updateWork(
  actor: { id: string; email: string },
  workId: string,
  data: {
    companyId?: string | null;
    customCompanyName?: string | null;
    title: string;
    description: string;
    todoDate: string;
  },
  ipAddress?: string
) {
  const existing = await prisma.work.findFirst({
    where: { id: workId, isDeleted: false },
    include: { company: { select: { id: true, name: true } } },
  });
  if (!existing) {
    throw new NotFoundError("Work not found");
  }

  const target = await resolveWorkCompanyTarget(data);

  const nextTitle = data.title.trim();
  const nextDescription = data.description.trim();
  const prevDateStr = formatDateOnly(existing.todoDate);
  const prevCompanyName =
    existing.company?.name ?? existing.customCompanyName ?? "";
  const titleChanged = (existing.title ?? null) !== nextTitle;
  const descriptionChanged = existing.description !== nextDescription;
  const companyChanged =
    (existing.companyId ?? null) !== target.companyId ||
    (existing.customCompanyName ?? null) !== target.customCompanyName;
  const dateChanged = prevDateStr !== data.todoDate;

  if (!titleChanged && !descriptionChanged && !companyChanged && !dateChanged) {
    return serializeWork(existing);
  }

  const todoDate = parseDateOnly(data.todoDate);
  const baseTimestamp = Date.now();
  let seqOffset = 0;
  const historyRows: Prisma.WorkHistoryCreateManyInput[] = [];

  if (companyChanged) {
    historyRows.push({
      workId,
      action: "COMPANY_CHANGED",
      actionDescription: "Changed assigned company.",
      oldValues: {
        companyId: existing.companyId ?? null,
        customCompanyName: existing.customCompanyName ?? null,
        companyName: prevCompanyName,
      },
      newValues: {
        companyId: target.companyId,
        customCompanyName: target.customCompanyName,
        companyName: target.companyName,
      },
      performedByAdminId: actor.id,
      performedByEmail: actor.email,
      createdDate: new Date(baseTimestamp + seqOffset++),
      createdBy: actor.email,
      latestUpdatedBy: actor.email,
    });
  }

  if (dateChanged) {
    historyRows.push({
      workId,
      action: "DATE_CHANGED",
      actionDescription: "Changed to-do date.",
      oldValues: { todoDate: prevDateStr },
      newValues: { todoDate: data.todoDate },
      performedByAdminId: actor.id,
      performedByEmail: actor.email,
      createdDate: new Date(baseTimestamp + seqOffset++),
      createdBy: actor.email,
      latestUpdatedBy: actor.email,
    });
  }

  if (titleChanged) {
    historyRows.push({
      workId,
      action: "TITLE_UPDATED",
      actionDescription: "Updated work title.",
      oldValues: { title: existing.title ?? null },
      newValues: { title: nextTitle },
      performedByAdminId: actor.id,
      performedByEmail: actor.email,
      createdDate: new Date(baseTimestamp + seqOffset++),
      createdBy: actor.email,
      latestUpdatedBy: actor.email,
    });
  }

  if (descriptionChanged) {
    historyRows.push({
      workId,
      action: "DESCRIPTION_UPDATED",
      actionDescription: "Updated work description.",
      oldValues: { description: existing.description },
      newValues: { description: nextDescription },
      performedByAdminId: actor.id,
      performedByEmail: actor.email,
      createdDate: new Date(baseTimestamp + seqOffset++),
      createdBy: actor.email,
      latestUpdatedBy: actor.email,
    });
  }

  const updated = await prisma.$transaction(async (tx) => {
    const work = await tx.work.update({
      where: { id: workId },
      data: {
        companyId: target.companyId,
        customCompanyName: target.customCompanyName,
        title: nextTitle,
        description: nextDescription,
        todoDate,
        latestUpdatedBy: actor.email,
      },
      include: { company: { select: { id: true, name: true } } },
    });

    const oldValues = {
      companyId: existing.companyId ?? null,
      customCompanyName: existing.customCompanyName ?? null,
      companyName: prevCompanyName,
      title: existing.title ?? null,
      description: existing.description,
      todoDate: prevDateStr,
    };
    const newValues = {
      companyId: target.companyId,
      customCompanyName: target.customCompanyName,
      companyName: target.companyName,
      title: work.title,
      description: work.description,
      todoDate: data.todoDate,
    };

    await Promise.all([
      tx.workHistory.createMany({ data: historyRows }),
      recordAuditLog(
        {
          adminId: actor.id,
          adminEmail: actor.email,
          action: "WORK_UPDATED",
          entityType: "Work",
          entityId: workId,
          oldValues,
          newValues,
          ipAddress,
        },
        tx
      ),
    ]);

    return work;
  });

  return serializeWork(updated);
}

export async function completeWork(
  actor: { id: string; email: string },
  workId: string,
  ipAddress?: string
) {
  const existing = await prisma.work.findFirst({
    where: {
      id: workId,
      isDeleted: false,
      OR: [{ companyId: null }, { company: { isDeleted: false } }],
    },
    include: { company: { select: { id: true, name: true } } },
  });
  if (!existing) {
    throw new NotFoundError("Work not found");
  }

  if (existing.completionStatus === "complete") {
    throw new BadRequestError("Work is already marked as complete");
  }

  const now = new Date();
  const updated = await prisma.$transaction(async (tx) => {
    const claimed = await tx.work.updateMany({
      where: {
        id: workId,
        isDeleted: false,
        completionStatus: "pending",
      },
      data: {
        completionStatus: "complete",
        completedAt: now,
        completedBy: actor.email,
        latestUpdatedBy: actor.email,
      },
    });

    if (claimed.count === 0) {
      throw new BadRequestError("Work is already marked as complete");
    }

    const work = await tx.work.findUniqueOrThrow({
      where: { id: workId },
      include: { company: { select: { id: true, name: true } } },
    });

    await Promise.all([
      tx.workHistory.create({
        data: {
          workId,
          action: "COMPLETED",
          actionDescription: "Marked this work as completed.",
          oldValues: { completionStatus: "pending" },
          newValues: {
            completionStatus: "complete",
            completedAt: now.toISOString(),
            completedBy: actor.email,
          },
          performedByAdminId: actor.id,
          performedByEmail: actor.email,
          createdBy: actor.email,
          latestUpdatedBy: actor.email,
        },
      }),
      recordAuditLog(
        {
          adminId: actor.id,
          adminEmail: actor.email,
          action: "WORK_COMPLETED",
          entityType: "Work",
          entityId: workId,
          oldValues: { completionStatus: "pending" },
          newValues: {
            completionStatus: "complete",
            completedBy: actor.email,
          },
          ipAddress,
        },
        tx
      ),
    ]);

    return work;
  });

  return serializeWork(updated);
}

export async function updateWorkStatus(
  actor: { id: string; email: string },
  workId: string,
  nextStatus: WorkStatus,
  ipAddress?: string
) {
  const existing = await prisma.work.findFirst({
    where: {
      id: workId,
      isDeleted: false,
      OR: [{ companyId: null }, { company: { isDeleted: false } }],
    },
    include: { company: { select: { id: true, name: true } } },
  });
  if (!existing) {
    throw new NotFoundError("Work not found");
  }

  if (existing.completionStatus !== "complete") {
    throw new BadRequestError(
      "Work must be marked Complete before its status can be updated."
    );
  }

  if (existing.status === "approved" || existing.status === "rejected") {
    throw new BadRequestError(
      `Work status is permanently locked at "${existing.status}" and cannot be changed.`
    );
  }

  if (
    !canTransitionWorkStatus(
      existing.status,
      nextStatus,
      existing.completionStatus
    )
  ) {
    throw new BadRequestError(
      `Invalid status transition from "${existing.status}" to "${nextStatus}".`
    );
  }

  const updated = await prisma.$transaction(async (tx) => {
    const claimed = await tx.work.updateMany({
      where: {
        id: workId,
        isDeleted: false,
        completionStatus: "complete",
        status: existing.status,
      },
      data: {
        status: nextStatus,
        latestUpdatedBy: actor.email,
      },
    });

    if (claimed.count === 0) {
      throw new BadRequestError(
        "Work status changed concurrently. Please refresh and try again."
      );
    }

    const work = await tx.work.findUniqueOrThrow({
      where: { id: workId },
      include: { company: { select: { id: true, name: true } } },
    });

    const statusActionDesc = `Changed status from ${WORK_STATUS_LABELS[existing.status]} to ${WORK_STATUS_LABELS[nextStatus]}.`;

    await Promise.all([
      tx.workHistory.create({
        data: {
          workId,
          action: "STATUS_CHANGED",
          actionDescription: statusActionDesc,
          oldValues: {
            status: existing.status,
            label: WORK_STATUS_LABELS[existing.status],
          },
          newValues: {
            status: nextStatus,
            label: WORK_STATUS_LABELS[nextStatus],
          },
          performedByAdminId: actor.id,
          performedByEmail: actor.email,
          createdBy: actor.email,
          latestUpdatedBy: actor.email,
        },
      }),
      recordAuditLog(
        {
          adminId: actor.id,
          adminEmail: actor.email,
          action: "WORK_STATUS_CHANGED",
          entityType: "Work",
          entityId: workId,
          oldValues: { status: existing.status },
          newValues: { status: nextStatus },
          ipAddress,
        },
        tx
      ),
    ]);

    return work;
  });

  return serializeWork(updated);
}

export async function softDeleteWork(
  actor: { id: string; email: string },
  workId: string,
  ipAddress?: string
): Promise<void> {
  const existing = await prisma.work.findFirst({
    where: { id: workId, isDeleted: false },
  });
  if (!existing) {
    throw new NotFoundError("Work not found");
  }

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.work.update({
      where: { id: workId },
      data: {
        isDeleted: true,
        deletedAt: now,
        deletedBy: actor.email,
        latestUpdatedBy: actor.email,
      },
    });

    await Promise.all([
      tx.workHistory.create({
        data: {
          workId,
          action: "DELETED",
          actionDescription: "Archived this work.",
          oldValues: { isDeleted: false },
          newValues: { isDeleted: true },
          performedByAdminId: actor.id,
          performedByEmail: actor.email,
          createdBy: actor.email,
          latestUpdatedBy: actor.email,
        },
      }),
      recordAuditLog(
        {
          adminId: actor.id,
          adminEmail: actor.email,
          action: "WORK_DELETED",
          entityType: "Work",
          entityId: workId,
          oldValues: { description: existing.description },
          ipAddress,
        },
        tx
      ),
    ]);
  });
}

export async function getWorkHistory(workId: string) {
  const work = await prisma.work.findFirst({
    where: { id: workId, isDeleted: false },
    select: { id: true },
  });
  if (!work) {
    throw new NotFoundError("Work not found");
  }

  const history = await prisma.workHistory.findMany({
    where: { workId },
    orderBy: [{ createdDate: "desc" }, { id: "desc" }],
  });
  return history.map(serializeWorkHistory);
}

/**
 * Controlled one-time safe migration from legacy frontend localStorage works.
 * Preserves IDs (via legacyClientId), dates, completionStatus, and status.
 */
export async function migrateLocalWorks(
  actor: { id: string; email: string },
  items: Array<{
    id: string;
    companyName: string;
    title?: string;
    description: string;
    todoDate: string;
    completionStatus: CompletionStatus;
    status: WorkStatus;
    createdAt?: string;
    completedAt?: string | null;
  }>,
  ipAddress?: string
) {
  let importedCount = 0;
  let skippedCount = 0;
  let createdCompaniesCount = 0;

  await prisma.$transaction(async (tx) => {
    const activeCompanies = await tx.company.findMany({
      where: { isDeleted: false },
      select: { id: true, name: true },
    });
    const companyMap = new Map<string, string>();
    for (const c of activeCompanies) {
      companyMap.set(c.name.trim().toLowerCase(), c.id);
    }

    for (const item of items) {
      const existingLegacy = await tx.work.findUnique({
        where: { legacyClientId: item.id },
        select: { id: true },
      });
      if (existingLegacy) {
        skippedCount += 1;
        continue;
      }

      const normalizedCompany = item.companyName.trim().toLowerCase();
      let companyId = companyMap.get(normalizedCompany);
      if (!companyId) {
        const createdCompany = await tx.company.create({
          data: {
            name: item.companyName.trim(),
            createdBy: actor.email,
            latestUpdatedBy: actor.email,
          },
        });
        companyId = createdCompany.id;
        companyMap.set(normalizedCompany, companyId);
        createdCompaniesCount += 1;
      }

      const createdAtDate =
        item.createdAt && !Number.isNaN(Date.parse(item.createdAt))
          ? new Date(item.createdAt)
          : new Date();
      const completedAtDate =
        item.completionStatus === "complete"
          ? item.completedAt && !Number.isNaN(Date.parse(item.completedAt))
            ? new Date(item.completedAt)
            : new Date()
          : null;

      const migratedWork = await tx.work.create({
        data: {
          legacyClientId: item.id,
          companyId,
          title: item.title?.trim() || null,
          description: item.description.trim(),
          todoDate: parseDateOnly(item.todoDate),
          completionStatus: item.completionStatus,
          status: item.status,
          completedAt: completedAtDate,
          completedBy:
            item.completionStatus === "complete" ? actor.email : null,
          createdDate: createdAtDate,
          createdBy: actor.email,
          latestUpdatedBy: actor.email,
        },
      });

      await tx.workHistory.create({
        data: {
          workId: migratedWork.id,
          action: "MIGRATED",
          actionDescription: "Migrated work from browser storage.",
          newValues: {
            legacyClientId: item.id,
            title: migratedWork.title,
            companyName: item.companyName.trim(),
            todoDate: item.todoDate,
            completionStatus: item.completionStatus,
            status: item.status,
          },
          performedByAdminId: actor.id,
          performedByEmail: actor.email,
          createdBy: actor.email,
          latestUpdatedBy: actor.email,
        },
      });

      importedCount += 1;
    }

    if (importedCount > 0) {
      await recordAuditLog(
        {
          adminId: actor.id,
          adminEmail: actor.email,
          action: "LOCAL_WORKS_MIGRATED",
          entityType: "Work",
          entityId: "batch",
          newValues: { importedCount, skippedCount, createdCompaniesCount },
          ipAddress,
        },
        tx
      );
    }
  });

  return { importedCount, skippedCount, createdCompaniesCount };
}
