import crypto from "node:crypto";

const TOKEN_FORMAT_PREFIX = "v1";
const IV_BYTES = 12;
const KEY_BYTES = 32;

/**
 * Parses a 32-byte AES-256 key from either 64 hex chars or Base64 encoding.
 */
export function parseEncryptionKey(rawKey: string | undefined): Buffer {
  const trimmed = (rawKey ?? "").trim();
  if (!trimmed) {
    throw new Error("OAUTH_TOKEN_ENCRYPTION_KEY is not configured.");
  }

  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }

  const base64Decoded = Buffer.from(trimmed, "base64");
  if (base64Decoded.length === KEY_BYTES) {
    return base64Decoded;
  }

  throw new Error(
    "OAUTH_TOKEN_ENCRYPTION_KEY must decode to 32 bytes (64 hex characters or 32-byte base64)."
  );
}

/**
 * Encrypts sensitive OAuth secrets/tokens using AES-256-GCM authenticated encryption.
 */
export function encryptTokenSecret(plaintext: string, rawKey = process.env.OAUTH_TOKEN_ENCRYPTION_KEY): string {
  if (!plaintext) {
    throw new Error("Cannot encrypt empty secret value.");
  }

  const key = parseEncryptionKey(rawKey);
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return [
    TOKEN_FORMAT_PREFIX,
    iv.toString("base64"),
    authTag.toString("base64"),
    ciphertext.toString("base64"),
  ].join(":");
}

/**
 * Decrypts AES-256-GCM OAuth token payloads created by encryptTokenSecret.
 */
export function decryptTokenSecret(
  encryptedPayload: string,
  rawKey = process.env.OAUTH_TOKEN_ENCRYPTION_KEY
): string {
  const parts = encryptedPayload.split(":");
  if (parts.length !== 4 || parts[0] !== TOKEN_FORMAT_PREFIX) {
    throw new Error("Invalid encrypted token payload format.");
  }

  const key = parseEncryptionKey(rawKey);
  const iv = Buffer.from(parts[1]!, "base64");
  const authTag = Buffer.from(parts[2]!, "base64");
  const ciphertext = Buffer.from(parts[3]!, "base64");

  if (iv.length !== IV_BYTES || authTag.length !== 16) {
    throw new Error("Malformed encrypted token envelope.");
  }

  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString("utf8");
  } catch {
    throw new Error("Failed to decrypt OAuth token payload (key mismatch or tampered ciphertext).");
  }
}

export interface PkcePair {
  codeVerifier: string;
  codeChallenge: string;
  codeChallengeMethod: "S256";
}

export function generatePkcePair(): PkcePair {
  const codeVerifier = crypto.randomBytes(32).toString("base64url");
  const codeChallenge = crypto.createHash("sha256").update(codeVerifier).digest("base64url");
  return {
    codeVerifier,
    codeChallenge,
    codeChallengeMethod: "S256",
  };
}

export function generateOpaqueStateToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function hashStateToken(stateToken: string): string {
  return crypto.createHash("sha256").update(stateToken).digest("hex");
}
