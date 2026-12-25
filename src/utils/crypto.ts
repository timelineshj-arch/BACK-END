import crypto from "crypto";
import { env } from "../config/env";

const PREFIX = "enc:v1:";

function deriveSecretKey(): Buffer {
  const secretSource = env.CREDENTIALS_ENCRYPTION_KEY || env.JWT_ACCESS_SECRET;
  return crypto.createHash("sha256").update(secretSource, "utf8").digest();
}

export function encryptCredentialSecret(plainText: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", deriveSecretKey(), iv);
  const encrypted = Buffer.concat([
    cipher.update(plainText, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

export function decryptCredentialSecret(payload: string | null | undefined): string {
  if (!payload) return "";
  if (!payload.startsWith(PREFIX)) {
    return payload;
  }
  const rest = payload.slice(PREFIX.length);
  const [ivB64, tagB64, cipherB64] = rest.split(":");
  if (!ivB64 || !tagB64 || !cipherB64) {
    throw new Error("Malformed encrypted credential payload");
  }
  const iv = Buffer.from(ivB64, "base64");
  const tag = Buffer.from(tagB64, "base64");
  const ciphertext = Buffer.from(cipherB64, "base64");

  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    deriveSecretKey(),
    iv
  );
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}
