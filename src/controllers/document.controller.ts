import { NextFunction, Request, Response } from "express";
import { ALLOWED_ORIGINS } from "../config/env";
import {
  deleteDocumentById,
  fetchDocumentBinaryStream,
  getActiveDocumentOrThrow,
  replaceDocumentById,
  updateDocumentMetadataById,
  uploadDocument,
} from "../services/document.service";
import { serializeDocument } from "../utils/serializers";
import { sendSuccess } from "../utils/response";

export async function uploadDocumentController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const doc = await uploadDocument(
      req.admin!,
      req.file,
      req.body,
      req.ip
    );
    sendSuccess(res, doc, 201, "Document uploaded successfully");
  } catch (err) {
    next(err);
  }
}

export async function replaceDocumentController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const doc = await replaceDocumentById(
      req.admin!,
      String(req.params.id),
      req.file,
      req.body,
      req.ip
    );
    sendSuccess(res, doc, 200, "Document replaced successfully");
  } catch (err) {
    next(err);
  }
}

export async function updateDocumentMetadataController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const doc = await updateDocumentMetadataById(
      req.admin!,
      String(req.params.id),
      req.body,
      req.ip
    );
    sendSuccess(res, doc, 200, "Document dates updated successfully");
  } catch (err) {
    next(err);
  }
}

export async function getDocumentController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const docId = String(req.params.id);
    const inline = req.query.inline === "1" || req.query.inline === "true";

    if (inline) {
      const { buffer, mimeType, filename } =
        await fetchDocumentBinaryStream(docId);
      const safeName = filename.replace(/["\r\n]/g, "_");
      const asciiName = safeName.replace(/[^\x20-\x7E]/g, "_");
      const frameAncestors = ["'self'", ...ALLOWED_ORIGINS].join(" ");
      res.removeHeader("X-Frame-Options");
      res.setHeader(
        "Content-Security-Policy",
        `frame-ancestors ${frameAncestors}`
      );
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Type", mimeType);
      res.setHeader(
        "Content-Disposition",
        `inline; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`
      );
      res.send(buffer);
      return;
    }

    const doc = await getActiveDocumentOrThrow(docId);
    sendSuccess(res, serializeDocument(doc));
  } catch (err) {
    next(err);
  }
}

export async function downloadDocumentController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { buffer, mimeType, filename } = await fetchDocumentBinaryStream(
      String(req.params.id)
    );
    const safeName = filename.replace(/["\r\n]/g, "_");
    const asciiName = safeName.replace(/[^\x20-\x7E]/g, "_");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Type", mimeType);
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`
    );
    res.send(buffer);
  } catch (err) {
    next(err);
  }
}

export async function deleteDocumentController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    await deleteDocumentById(req.admin!, String(req.params.id), req.ip);
    sendSuccess(res, null, 200, "Document deleted successfully");
  } catch (err) {
    next(err);
  }
}
