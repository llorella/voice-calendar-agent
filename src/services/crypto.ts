import { createCipheriv, createDecipheriv, createHash, randomBytes } from "crypto";
import { config } from "../config";

const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

function loadEncryptionKey(): Buffer {
  const maybeBase64 = config.TOKEN_ENCRYPTION_KEY.trim();

  let key: Buffer;
  try {
    key = Buffer.from(maybeBase64, "base64");
  } catch {
    throw new Error("TOKEN_ENCRYPTION_KEY must be base64-encoded 32-byte key");
  }

  if (key.length !== KEY_BYTES) {
    throw new Error("TOKEN_ENCRYPTION_KEY must decode to 32 bytes");
  }

  return key;
}

const encryptionKey = loadEncryptionKey();

export function encryptSecret(plaintext: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey, iv, {
    authTagLength: TAG_BYTES,
  });

  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();

  return [
    "enc",
    "v1",
    iv.toString("base64url"),
    tag.toString("base64url"),
    encrypted.toString("base64url"),
  ].join(":");
}

export function decryptSecret(serialized: string): string {
  const [prefix, version, ivB64, tagB64, ciphertextB64] = serialized.split(":");

  if (prefix !== "enc" || version !== "v1" || !ivB64 || !tagB64 || !ciphertextB64) {
    throw new Error("Encrypted token format is invalid");
  }

  const iv = Buffer.from(ivB64, "base64url");
  const tag = Buffer.from(tagB64, "base64url");
  const ciphertext = Buffer.from(ciphertextB64, "base64url");

  const decipher = createDecipheriv("aes-256-gcm", encryptionKey, iv, {
    authTagLength: TAG_BYTES,
  });
  decipher.setAuthTag(tag);

  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);

  return decrypted.toString("utf8");
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function randomOpaqueToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}
