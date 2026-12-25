import { CompletionStatus, Prisma, WorkStatus } from "@prisma/client";
import { prisma } from "../config/prisma";
import { BadRequestError, NotFoundError } from "../utils/errors";
import {
  formatDateOnly,
  getTodayDateInTimezone,
  parseDateOnly,
} from "../utils/date";
import { recordAuditLog } from "../utils/audit";
import { serializeWork, serializeWorkHistory } from "../utils/serializers";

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
    Prisma.sql`c.is_deleted = false`,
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
      Prisma.sql`(w.description ILIKE ${qPattern} OR c.name ILIKE ${qPattern})`
    );
  }

  const whereSql = Prisma.join(sqlFilters, " AND ");
  const skip = (params.page - 1) * params.limit;

  interface WorkListRow {
    id: string;
    legacy_client_id: string | null;
    company_id: string;
    company_name: string;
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
      c.name AS company_name,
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
    INNER JOIN companies c ON c.id = w.company_id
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
      companyId: w.company_id,
      companyName: w.company_name,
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

export async function getWorkById(workId: string) {
  const work = await prisma.work.findFirst({
    where: { id: workId, isDeleted: false, company: { isDeleted: false } },
    include: {
      company: { select: { id: true, name: true } },
      history: { orderBy: { createdDate: "desc" } },
    },
  });
  if (!work) {
    throw new NotFoundError("Work not found");
  }
  return {
    ...serializeWork(work),
    history: work.history.map(serializeWorkHistory),
  };
}

export async function createWork(
  actor: { id: string; email: string },
  data: { companyId: string; description: string; todoDate: string },
  ipAddress?: string
) {
  const company = await prisma.company.findFirst({
    where: { id: data.companyId, isDeleted: false },
    select: { id: true, name: true },
  });
  if (!company) {
    throw new NotFoundError(
      "Company not found. Please add the company in Company Management first."
    );
  }

  const todoDate = parseDateOnly(data.todoDate);

  const created = await prisma.$transaction(async (tx) => {
    const work = await tx.work.create({
      data: {
        companyId: company.id,
        description: data.description.trim(),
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
          newValues: {
            companyId: company.id,
            companyName: company.name,
            description: work.description,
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
            companyId: company.id,
            companyName: company.name,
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
  data: { companyId: string; description: string; todoDate: string },
  ipAddress?: string
) {
  const existing = await prisma.work.findFirst({
    where: { id: workId, isDeleted: false },
    include: { company: { select: { id: true, name: true } } },
  });
  if (!existing) {
    throw new NotFoundError("Work not found");
  }

  const targetCompany = await prisma.company.findFirst({
    where: { id: data.companyId, isDeleted: false },
    select: { id: true, name: true },
  });
  if (!targetCompany) {
    throw new NotFoundError("Company not found");
  }

  const todoDate = parseDateOnly(data.todoDate);

  const updated = await prisma.$transaction(async (tx) => {
    const work = await tx.work.update({
      where: { id: workId },
      data: {
        companyId: targetCompany.id,
        description: data.description.trim(),
        todoDate,
        latestUpdatedBy: actor.email,
      },
      include: { company: { select: { id: true, name: true } } },
    });

    const oldValues = {
      companyId: existing.companyId,
      companyName: existing.company.name,
      description: existing.description,
      todoDate: formatDateOnly(existing.todoDate),
    };
    const newValues = {
      companyId: targetCompany.id,
      companyName: targetCompany.name,
      description: work.description,
      todoDate: data.todoDate,
    };

    await Promise.all([
      tx.workHistory.create({
        data: {
          workId,
          action: "UPDATED",
          oldValues,
          newValues,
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
    where: { id: workId, isDeleted: false, company: { isDeleted: false } },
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
    where: { id: workId, isDeleted: false, company: { isDeleted: false } },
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

    await Promise.all([
      tx.workHistory.create({
        data: {
          workId,
          action: "STATUS_CHANGED",
          oldValues: { status: existing.status },
          newValues: { status: nextStatus },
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
    orderBy: { createdDate: "desc" },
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
          newValues: {
            legacyClientId: item.id,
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
