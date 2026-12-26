import { DocumentCategory, DocumentEntityType, Prisma } from "@prisma/client";
import { prisma } from "../config/prisma";
import { AppError, BadRequestError, NotFoundError } from "../utils/errors";
import { formatDateOnly, parseOptionalDateOnly } from "../utils/date";
import { validateUploadedFile } from "../utils/fileValidation";
import { recordAuditLog } from "../utils/audit";
import { serializeDocument } from "../utils/serializers";
import {
  deleteFromCloudinary,
  getSignedCloudinaryAccessUrl,
  uploadBufferToCloudinary,
} from "./cloudinary.service";
import { updateCompanyEChannelDates } from "./company.service";
import {
  markObsoleteNotificationsForTarget,
  scheduleBackgroundExpirySync,
} from "./expiry.service";

const CATEGORIES_WITHOUT_DATES = new Set<DocumentCategory>([
  "PHOTO",
  "CONTRACT",
]);

const COMPANY_CATEGORY_DATE_FIELD: Partial<
  Record<
    DocumentCategory,
    "tradeLicenceDate" | "eChannelDate" | "establishmentCardDate" | "tenancyDate"
  >
> = {
  TRADE_LICENCE: "tradeLicenceDate",
  E_CHANNEL: "eChannelDate",
  ESTABLISHMENT_CARD: "establishmentCardDate",
  TENANCY: "tenancyDate",
};

async function syncCompanyCategoryDate(
  tx: Prisma.TransactionClient,
  companyId: string,
  category: DocumentCategory,
  expiryDate: Date | null,
  actorEmail: string,
  syncNull = false,
  issueDate?: Date | null
): Promise<void> {
  const dateField = COMPANY_CATEGORY_DATE_FIELD[category];
  if (!dateField) return;

  const data: Prisma.CompanyUpdateInput = {
    latestUpdatedBy: actorEmail,
  };
  let hasUpdate = false;

  if (expiryDate || syncNull) {
    data[dateField] = expiryDate;
    hasUpdate = true;
  }

  if (category === "E_CHANNEL" && issueDate !== undefined && (issueDate || syncNull)) {
    data.eChannelIssueDate = issueDate;
    hasUpdate = true;
  }

  if (!hasUpdate) return;

  await tx.company.update({
    where: { id: companyId },
    data,
  });
}

export async function uploadDocument(
  actor: { id: string; email: string },
  file: Express.Multer.File | undefined,
  body: {
    entityType: DocumentEntityType;
    companyId?: string;
    employeeId?: string;
    companyOwnerId?: string;
    category: DocumentCategory;
    issueDate?: string;
    expiryDate?: string;
    replaceExisting?: boolean;
  },
  ipAddress?: string
) {
  if (!file) {
    if (
      body.entityType === "COMPANY" &&
      body.category === "E_CHANNEL" &&
      body.companyId
    ) {
      const updated = await updateCompanyEChannelDates(
        actor,
        body.companyId,
        {
          issueDate: body.issueDate ?? null,
          expiryDate: body.expiryDate ?? null,
        },
        ipAddress
      );
      return updated.document;
    }
    throw new BadRequestError("No document file provided");
  }

  const validatedFile = validateUploadedFile(file);
  const skipDates =
    body.entityType === "COMPANY_OWNER" ||
    CATEGORIES_WITHOUT_DATES.has(body.category);
  const issueDate = skipDates ? null : parseOptionalDateOnly(body.issueDate);
  const expiryDate = skipDates ? null : parseOptionalDateOnly(body.expiryDate);

  let resolvedCompanyId: string | null = null;
  let resolvedEmployeeId: string | null = null;
  let resolvedCompanyOwnerId: string | null = null;

  if (body.entityType === "COMPANY") {
    const company = await prisma.company.findFirst({
      where: { id: body.companyId, isDeleted: false },
      select: { id: true },
    });
    if (!company) {
      throw new NotFoundError("Company not found");
    }
    resolvedCompanyId = company.id;
  } else if (body.entityType === "COMPANY_OWNER") {
    const owner = await prisma.companyOwner.findFirst({
      where: {
        id: body.companyOwnerId,
        isDeleted: false,
        company: { isDeleted: false },
      },
      select: { id: true, companyId: true },
    });
    if (!owner) {
      throw new NotFoundError("Company owner not found");
    }
    resolvedCompanyOwnerId = owner.id;
  } else {
    const employee = await prisma.employee.findFirst({
      where: {
        id: body.employeeId,
        isDeleted: false,
        company: { isDeleted: false },
      },
      select: { id: true, companyId: true },
    });
    if (!employee) {
      throw new NotFoundError("Employee not found");
    }
    resolvedEmployeeId = employee.id;
    resolvedCompanyId = employee.companyId;
  }

  const existingToReplace =
    body.replaceExisting && body.category !== "OTHER"
      ? await prisma.document.findFirst({
        where: {
          entityType: body.entityType,
          ...(body.entityType === "COMPANY"
            ? { companyId: resolvedCompanyId }
            : body.entityType === "COMPANY_OWNER"
              ? { companyOwnerId: resolvedCompanyOwnerId }
              : { employeeId: resolvedEmployeeId }),
          category: body.category,
          isDeleted: false,
        },
        orderBy: { createdDate: "desc" },
      })
      : null;

  const folderTargetId =
    body.entityType === "COMPANY"
      ? resolvedCompanyId!
      : body.entityType === "COMPANY_OWNER"
        ? resolvedCompanyOwnerId!
        : resolvedEmployeeId!;
  const folder = `timeline-work-track/${body.entityType.toLowerCase()}/${folderTargetId}`;

  const uploaded = await uploadBufferToCloudinary({
    buffer: file.buffer,
    folder,
    resourceType: validatedFile.resourceType,
    extension: validatedFile.extension,
  });

  let createdDoc;
  try {
    createdDoc = await prisma.$transaction(async (tx) => {
      if (existingToReplace) {
        await tx.document.update({
          where: { id: existingToReplace.id },
          data: {
            isDeleted: true,
            deletedAt: new Date(),
            deletedBy: actor.email,
            latestUpdatedBy: actor.email,
          },
        });
      }

      const doc = await tx.document.create({
        data: {
          entityType: body.entityType,
          companyId:
            body.entityType === "COMPANY" ? resolvedCompanyId : null,
          employeeId:
            body.entityType === "EMPLOYEE" ? resolvedEmployeeId : null,
          companyOwnerId:
            body.entityType === "COMPANY_OWNER"
              ? resolvedCompanyOwnerId
              : null,
          category: body.category,
          cloudinaryPublicId: uploaded.publicId,
          resourceType: uploaded.resourceType,
          originalFilename: validatedFile.safeOriginalFilename,
          mimeType: validatedFile.verifiedMimeType,
          fileSize: file.size,
          secureUrl: uploaded.secureUrl,
          issueDate,
          expiryDate,
          createdBy: actor.email,
          latestUpdatedBy: actor.email,
        },
      });

      // Keep corresponding company document date synchronized if provided
      if (body.entityType === "COMPANY" && resolvedCompanyId) {
        await syncCompanyCategoryDate(
          tx,
          resolvedCompanyId,
          body.category,
          expiryDate,
          actor.email
        );
      }

      await recordAuditLog(
        {
          adminId: actor.id,
          adminEmail: actor.email,
          action: existingToReplace ? "DOCUMENT_REPLACED" : "DOCUMENT_UPLOADED",
          entityType: "Document",
          entityId: doc.id,
          oldValues: existingToReplace
            ? {
              previousDocumentId: existingToReplace.id,
              originalFilename: existingToReplace.originalFilename,
            }
            : null,
          newValues: {
            entityType: doc.entityType,
            companyId: doc.companyId,
            employeeId: doc.employeeId,
            companyOwnerId: doc.companyOwnerId,
            category: doc.category,
            originalFilename: doc.originalFilename,
            fileSize: doc.fileSize,
          },
          ipAddress,
        },
        tx
      );

      return doc;
    });
  } catch (err) {
    // Roll back Cloudinary upload if DB transaction failed
    await deleteFromCloudinary(uploaded.publicId, uploaded.resourceType);
    throw err;
  }

  // Only delete old Cloudinary asset after DB update committed
  if (existingToReplace) {
    await deleteFromCloudinary(
      existingToReplace.cloudinaryPublicId,
      existingToReplace.resourceType
    );
    if (body.entityType !== "COMPANY_OWNER") {
      await markObsoleteNotificationsForTarget({
        entityType: body.entityType,
        companyId: resolvedCompanyId,
        employeeId: resolvedEmployeeId,
        documentCategory: body.category,
        currentExpiryDate: expiryDate,
        actorEmail: actor.email,
      });
    }
  }

  if (expiryDate && body.entityType !== "COMPANY_OWNER") {
    scheduleBackgroundExpirySync(
      actor.email,
      body.entityType === "EMPLOYEE" && resolvedEmployeeId
        ? { employeeId: resolvedEmployeeId }
        : resolvedCompanyId
          ? { companyId: resolvedCompanyId }
          : undefined
    );
  }

  return serializeDocument(createdDoc);
}

export async function updateDocumentMetadataById(
  actor: { id: string; email: string },
  documentId: string,
  body: { issueDate?: string | null; expiryDate?: string | null },
  ipAddress?: string
) {
  const existing = await getActiveDocumentOrThrow(documentId);

  if (
    existing.entityType === "COMPANY_OWNER" ||
    CATEGORIES_WITHOUT_DATES.has(existing.category)
  ) {
    return serializeDocument(existing);
  }

  const nextIssueDate =
    body.issueDate !== undefined
      ? parseOptionalDateOnly(body.issueDate)
      : existing.issueDate;
  const nextExpiryDate =
    body.expiryDate !== undefined
      ? parseOptionalDateOnly(body.expiryDate)
      : existing.expiryDate;

  const prevIssueStr = formatDateOnly(existing.issueDate);
  const nextIssueStr = formatDateOnly(nextIssueDate);
  const prevExpiryStr = formatDateOnly(existing.expiryDate);
  const nextExpiryStr = formatDateOnly(nextExpiryDate);

  // Scenario C: No changes — avoid unnecessary DB writes or storage calls
  if (prevIssueStr === nextIssueStr && prevExpiryStr === nextExpiryStr) {
    return serializeDocument(existing);
  }

  const updatedDoc = await prisma.$transaction(async (tx) => {
    const doc = await tx.document.update({
      where: { id: documentId },
      data: {
        issueDate: nextIssueDate,
        expiryDate: nextExpiryDate,
        latestUpdatedBy: actor.email,
      },
    });

    if (
      existing.entityType === "COMPANY" &&
      existing.companyId &&
      (body.expiryDate !== undefined || body.issueDate !== undefined)
    ) {
      await syncCompanyCategoryDate(
        tx,
        existing.companyId,
        existing.category,
        nextExpiryDate,
        actor.email,
        true,
        body.issueDate !== undefined ? nextIssueDate : undefined
      );
    }

    await recordAuditLog(
      {
        adminId: actor.id,
        adminEmail: actor.email,
        action: "DOCUMENT_DATES_UPDATED",
        entityType: "Document",
        entityId: documentId,
        oldValues: {
          issueDate: prevIssueStr,
          expiryDate: prevExpiryStr,
          originalFilename: existing.originalFilename,
        },
        newValues: {
          issueDate: nextIssueStr,
          expiryDate: nextExpiryStr,
          originalFilename: existing.originalFilename,
        },
        ipAddress,
      },
      tx
    );

    return doc;
  });

  if (prevExpiryStr !== nextExpiryStr) {
    await markObsoleteNotificationsForTarget({
      entityType: existing.entityType,
      companyId: existing.companyId,
      employeeId: existing.employeeId,
      documentCategory: existing.category,
      currentExpiryDate: nextExpiryDate,
      actorEmail: actor.email,
    });

    if (nextExpiryDate) {
      scheduleBackgroundExpirySync(
        actor.email,
        existing.entityType === "EMPLOYEE" && existing.employeeId
          ? { employeeId: existing.employeeId }
          : existing.companyId
            ? { companyId: existing.companyId }
            : undefined
      );
    }
  }

  return serializeDocument(updatedDoc);
}

export async function replaceDocumentById(
  actor: { id: string; email: string },
  documentId: string,
  file: Express.Multer.File | undefined,
  body: { issueDate?: string; expiryDate?: string; replaceFile?: boolean },
  ipAddress?: string
) {
  if (!file) {
    if (
      body.replaceFile !== true &&
      (body.issueDate !== undefined || body.expiryDate !== undefined)
    ) {
      return updateDocumentMetadataById(actor, documentId, body, ipAddress);
    }
    throw new BadRequestError("No replacement document file provided");
  }

  const existing = await prisma.document.findFirst({
    where: { id: documentId, isDeleted: false },
  });
  if (!existing) {
    throw new NotFoundError("Document not found");
  }

  const validatedFile = validateUploadedFile(file);
  const skipDates =
    existing.entityType === "COMPANY_OWNER" ||
    CATEGORIES_WITHOUT_DATES.has(existing.category);
  const issueDate = skipDates
    ? null
    : body.issueDate !== undefined
      ? parseOptionalDateOnly(body.issueDate)
      : existing.issueDate;
  const expiryDate = skipDates
    ? null
    : body.expiryDate !== undefined
      ? parseOptionalDateOnly(body.expiryDate)
      : existing.expiryDate;

  const targetId =
    existing.entityType === "COMPANY"
      ? existing.companyId!
      : existing.entityType === "COMPANY_OWNER"
        ? existing.companyOwnerId!
        : existing.employeeId!;
  const folder = `timeline-work-track/${existing.entityType.toLowerCase()}/${targetId}`;

  const uploaded = await uploadBufferToCloudinary({
    buffer: file.buffer,
    folder,
    resourceType: validatedFile.resourceType,
    extension: validatedFile.extension,
  });

  let updatedDoc;
  try {
    updatedDoc = await prisma.$transaction(async (tx) => {
      const doc = await tx.document.update({
        where: { id: documentId },
        data: {
          cloudinaryPublicId: uploaded.publicId,
          resourceType: uploaded.resourceType,
          originalFilename: validatedFile.safeOriginalFilename,
          mimeType: validatedFile.verifiedMimeType,
          fileSize: file.size,
          secureUrl: uploaded.secureUrl,
          issueDate,
          expiryDate,
          latestUpdatedBy: actor.email,
        },
      });

      if (existing.entityType === "COMPANY" && existing.companyId) {
        await syncCompanyCategoryDate(
          tx,
          existing.companyId,
          existing.category,
          expiryDate,
          actor.email
        );
      }

      await recordAuditLog(
        {
          adminId: actor.id,
          adminEmail: actor.email,
          action: "DOCUMENT_REPLACED",
          entityType: "Document",
          entityId: documentId,
          oldValues: { originalFilename: existing.originalFilename },
          newValues: { originalFilename: doc.originalFilename, fileSize: doc.fileSize },
          ipAddress,
        },
        tx
      );

      return doc;
    });
  } catch (err) {
    await deleteFromCloudinary(uploaded.publicId, uploaded.resourceType);
    throw err;
  }

  await deleteFromCloudinary(
    existing.cloudinaryPublicId,
    existing.resourceType
  );

  if (existing.entityType !== "COMPANY_OWNER") {
    await markObsoleteNotificationsForTarget({
      entityType: existing.entityType,
      companyId: existing.companyId,
      employeeId: existing.employeeId,
      documentCategory: existing.category,
      currentExpiryDate: expiryDate,
      actorEmail: actor.email,
    });

    if (expiryDate) {
      scheduleBackgroundExpirySync(
        actor.email,
        existing.entityType === "EMPLOYEE" && existing.employeeId
          ? { employeeId: existing.employeeId }
          : existing.companyId
            ? { companyId: existing.companyId }
            : undefined
      );
    }
  }

  return serializeDocument(updatedDoc);
}

export async function getActiveDocumentOrThrow(documentId: string) {
  const doc = await prisma.document.findFirst({
    where: { id: documentId, isDeleted: false },
    include: {
      company: { select: { id: true, isDeleted: true } },
      employee: {
        select: {
          id: true,
          isDeleted: true,
          company: { select: { isDeleted: true } },
        },
      },
      companyOwner: {
        select: {
          id: true,
          isDeleted: true,
          company: { select: { isDeleted: true } },
        },
      },
    },
  });

  if (!doc) {
    throw new NotFoundError("Document not found");
  }

  if (doc.entityType === "COMPANY" && doc.company?.isDeleted) {
    throw new NotFoundError("Associated company is archived");
  }

  if (
    doc.entityType === "EMPLOYEE" &&
    (doc.employee?.isDeleted || doc.employee?.company.isDeleted)
  ) {
    throw new NotFoundError("Associated employee is archived");
  }

  if (
    doc.entityType === "COMPANY_OWNER" &&
    (doc.companyOwner?.isDeleted || doc.companyOwner?.company.isDeleted)
  ) {
    throw new NotFoundError("Associated owner or company is archived");
  }

  return doc;
}

export async function fetchDocumentBinaryStream(documentId: string): Promise<{
  buffer: Buffer;
  mimeType: string;
  filename: string;
}> {
  const doc = await getActiveDocumentOrThrow(documentId);
  const signedUrl = getSignedCloudinaryAccessUrl({
    publicId: doc.cloudinaryPublicId,
    resourceType: doc.resourceType,
    secureUrl: doc.secureUrl,
  });

  const response = await fetch(signedUrl);
  if (!response.ok) {
    throw new AppError(
      502,
      "Unable to retrieve document from storage provider.",
      "CLOUDINARY_FETCH_FAILED"
    );
  }

  const arrayBuffer = await response.arrayBuffer();
  return {
    buffer: Buffer.from(arrayBuffer),
    mimeType: doc.mimeType,
    filename: doc.originalFilename,
  };
}

export async function deleteDocumentById(
  actor: { id: string; email: string },
  documentId: string,
  ipAddress?: string
): Promise<void> {
  const doc = await getActiveDocumentOrThrow(documentId);

  await prisma.$transaction(async (tx) => {
    await tx.document.update({
      where: { id: documentId },
      data: {
        isDeleted: true,
        deletedAt: new Date(),
        deletedBy: actor.email,
        latestUpdatedBy: actor.email,
      },
    });

    await recordAuditLog(
      {
        adminId: actor.id,
        adminEmail: actor.email,
        action: "DOCUMENT_DELETED",
        entityType: "Document",
        entityId: documentId,
        oldValues: {
          category: doc.category,
          originalFilename: doc.originalFilename,
        },
        ipAddress,
      },
      tx
    );
  });

  await deleteFromCloudinary(doc.cloudinaryPublicId, doc.resourceType);
  if (doc.entityType !== "COMPANY_OWNER") {
    await markObsoleteNotificationsForTarget({
      entityType: doc.entityType,
      companyId: doc.companyId,
      employeeId: doc.employeeId,
      documentCategory: doc.category,
      currentExpiryDate: null,
      actorEmail: actor.email,
    });
  }
}
