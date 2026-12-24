import path from "path";
import { CloudinaryResourceType } from "@prisma/client";
import { BadRequestError } from "./errors";

export type AllowedExtension = "png" | "jpg" | "jpeg" | "pdf" | "doc" | "docx";

const ALLOWED_EXTENSION_MIMES: Record<AllowedExtension, string[]> = {
  png: ["image/png"],
  jpg: ["image/jpeg", "image/pjpeg"],
  jpeg: ["image/jpeg", "image/pjpeg"],
  pdf: ["application/pdf"],
  doc: ["application/msword", "application/vnd.ms-word"],
  docx: [
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ],
};

const BLOCKED_EXTENSIONS = new Set([
  "exe",
  "js",
  "mjs",
  "cjs",
  "ts",
  "html",
  "htm",
  "svg",
  "sh",
  "bash",
  "bat",
  "cmd",
  "ps1",
  "zip",
  "rar",
  "7z",
  "tar",
  "gz",
  "php",
  "py",
  "rb",
  "pl",
  "jar",
  "msi",
  "dll",
]);

export interface ValidatedFileInfo {
  extension: AllowedExtension;
  safeOriginalFilename: string;
  verifiedMimeType: string;
  resourceType: CloudinaryResourceType;
}

export function sanitizeFilename(rawName: string): string {
  const base = path.basename(rawName).replace(/[^\w.\- ()]/g, "_").trim();
  return base.slice(0, 180) || "document";
}

function hasPrefix(buffer: Buffer, bytes: number[]): boolean {
  if (buffer.length < bytes.length) return false;
  return bytes.every((byte, idx) => buffer[idx] === byte);
}

function verifyMagicBytes(buffer: Buffer, ext: AllowedExtension): boolean {
  switch (ext) {
    case "png":
      return hasPrefix(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case "jpg":
    case "jpeg":
      return hasPrefix(buffer, [0xff, 0xd8, 0xff]);
    case "pdf":
      return hasPrefix(buffer, [0x25, 0x50, 0x44, 0x46, 0x2d]); // %PDF-
    case "doc":
      // OLE2 Compound Binary File
      return hasPrefix(buffer, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    case "docx": {
      // ZIP local file header + OOXML word markers so arbitrary .zip files are rejected
      if (!hasPrefix(buffer, [0x50, 0x4b, 0x03, 0x04])) {
        return false;
      }
      const preview = buffer.subarray(0, Math.min(buffer.length, 65536)).toString("latin1");
      return (
        preview.includes("[Content_Types].xml") || preview.includes("word/")
      );
    }
  }
}

export function validateUploadedFile(
  file: Express.Multer.File
): ValidatedFileInfo {
  if (!file || !file.buffer || file.buffer.length === 0) {
    throw new BadRequestError("Uploaded file is empty or missing");
  }

  const safeOriginalFilename = sanitizeFilename(file.originalname);
  const rawExt = path.extname(safeOriginalFilename).toLowerCase().replace(/^\./, "");

  if (!rawExt || BLOCKED_EXTENSIONS.has(rawExt)) {
    throw new BadRequestError(
      `File type ".${rawExt || "unknown"}" is not permitted. Allowed formats: PNG, JPG, JPEG, PDF, DOC, DOCX.`
    );
  }

  if (!(rawExt in ALLOWED_EXTENSION_MIMES)) {
    throw new BadRequestError(
      `Unsupported file extension ".${rawExt}". Allowed formats: PNG, JPG, JPEG, PDF, DOC, DOCX.`
    );
  }

  const ext = rawExt as AllowedExtension;
  const allowedMimes = ALLOWED_EXTENSION_MIMES[ext];
  const clientMime = (file.mimetype || "").toLowerCase();

  // Some browsers send application/octet-stream for .doc/.docx, but we still reject blatantly wrong types like text/html or application/javascript
  const isSuspiciousMime =
    clientMime.includes("html") ||
    clientMime.includes("javascript") ||
    clientMime.includes("svg") ||
    clientMime.includes("x-msdownload") ||
    clientMime.includes("x-sh");

  if (
    isSuspiciousMime ||
    (clientMime &&
      clientMime !== "application/octet-stream" &&
      !allowedMimes.includes(clientMime))
  ) {
    throw new BadRequestError(
      `Invalid MIME type "${file.mimetype}" for .${ext} file`
    );
  }

  if (!verifyMagicBytes(file.buffer, ext)) {
    throw new BadRequestError(
      `File content does not match the expected .${ext.toUpperCase()} signature`
    );
  }

  const isImage = ext === "png" || ext === "jpg" || ext === "jpeg";

  return {
    extension: ext,
    safeOriginalFilename,
    verifiedMimeType: allowedMimes[0],
    resourceType: isImage ? "IMAGE" : "RAW",
  };
}
