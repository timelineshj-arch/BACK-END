import crypto from "crypto";
import { CloudinaryResourceType } from "@prisma/client";
import {
  cloudinary,
  ensureCloudinaryConfigured,
} from "../config/cloudinary";
import { AppError } from "../utils/errors";
import { AllowedExtension } from "../utils/fileValidation";

export interface CloudinaryUploadResult {
  publicId: string;
  secureUrl: string;
  resourceType: CloudinaryResourceType;
}

export async function uploadBufferToCloudinary(params: {
  buffer: Buffer;
  folder: string;
  resourceType: CloudinaryResourceType;
  extension: AllowedExtension;
}): Promise<CloudinaryUploadResult> {
  if (!ensureCloudinaryConfigured()) {
    throw new AppError(
      503,
      "Document storage (Cloudinary) is not configured on the server.",
      "CLOUDINARY_NOT_CONFIGURED"
    );
  }

  const cldResourceType = params.resourceType === "IMAGE" ? "image" : "raw";
  const uniqueId = crypto.randomUUID();
  const publicId =
    cldResourceType === "raw"
      ? `${params.folder}/${uniqueId}.${params.extension}`
      : `${params.folder}/${uniqueId}`;

  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        public_id: publicId,
        resource_type: cldResourceType,
        type: "authenticated",
        overwrite: false,
      },
      (error, result) => {
        if (error || !result) {
          reject(
            new AppError(
              502,
              "Failed to upload document to storage provider.",
              "CLOUDINARY_UPLOAD_FAILED"
            )
          );
          return;
        }
        resolve({
          publicId: result.public_id,
          secureUrl: result.secure_url,
          resourceType: params.resourceType,
        });
      }
    );

    stream.end(params.buffer);
  });
}

export async function deleteFromCloudinary(
  publicId: string,
  resourceType: CloudinaryResourceType
): Promise<void> {
  if (!ensureCloudinaryConfigured()) {
    return;
  }

  const cldResourceType = resourceType === "IMAGE" ? "image" : "raw";

  try {
    await cloudinary.uploader.destroy(publicId, {
      resource_type: cldResourceType,
      type: "authenticated",
      invalidate: true,
    });
  } catch (err) {
    console.error("[cloudinary] Failed to delete asset:", publicId, err);
  }
}

export function getSignedCloudinaryAccessUrl(params: {
  publicId: string;
  resourceType: CloudinaryResourceType;
  secureUrl: string;
}): string {
  if (!ensureCloudinaryConfigured()) {
    return params.secureUrl;
  }

  if (params.resourceType === "RAW") {
    return cloudinary.utils.private_download_url(params.publicId, "", {
      resource_type: "raw",
      type: "authenticated",
      expires_at: Math.floor(Date.now() / 1000) + 300,
    });
  }

  return cloudinary.url(params.publicId, {
    resource_type: "image",
    type: "authenticated",
    sign_url: true,
    secure: true,
  });
}
