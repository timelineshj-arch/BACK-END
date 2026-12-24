import { v2 as cloudinary } from "cloudinary";
import { env } from "./env";

function getCloudinaryCredentials() {
  const cloudName = (
    process.env.CLOUDINARY_CLOUD_NAME ||
    env.CLOUDINARY_CLOUD_NAME ||
    ""
  ).trim();
  const apiKey = (
    process.env.CLOUDINARY_API_KEY ||
    env.CLOUDINARY_API_KEY ||
    ""
  ).trim();
  const apiSecret = (
    process.env.CLOUDINARY_API_SECRET ||
    env.CLOUDINARY_API_SECRET ||
    ""
  ).trim();

  return { cloudName, apiKey, apiSecret };
}

export function isCloudinaryConfigured(): boolean {
  const { cloudName, apiKey, apiSecret } = getCloudinaryCredentials();
  return Boolean(cloudName && apiKey && apiSecret);
}

export function ensureCloudinaryConfigured(): boolean {
  const { cloudName, apiKey, apiSecret } = getCloudinaryCredentials();
  if (!cloudName || !apiKey || !apiSecret) {
    return false;
  }

  cloudinary.config({
    cloud_name: cloudName,
    api_key: apiKey,
    api_secret: apiSecret,
    secure: true,
  });
  return true;
}

ensureCloudinaryConfigured();

export { cloudinary };
