import { config } from "../config";
import {
  createHandoffTokenRecord,
  consumeHandoffToken,
  findActiveHandoffTokenByCallSid,
} from "../db/handoffTokens";
import {
  decryptSecret,
  encryptSecret,
  randomOpaqueToken,
  sha256Hex,
} from "./crypto";

export async function issueHandoffToken(
  phoneNumber: string,
  callSid: string
): Promise<string> {
  const existingEncryptedToken = await findActiveHandoffTokenByCallSid(callSid);
  if (existingEncryptedToken) {
    return decryptSecret(existingEncryptedToken);
  }

  const rawToken = randomOpaqueToken(24);
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + config.HANDOFF_TOKEN_TTL_SECONDS * 1000);
  const rawTokenEnc = encryptSecret(rawToken);

  const inserted = await createHandoffTokenRecord({
    tokenHash,
    rawTokenEnc,
    callSid,
    phoneNumber,
    expiresAt,
  });

  if (inserted) {
    return rawToken;
  }

  const racedToken = await findActiveHandoffTokenByCallSid(callSid);
  if (racedToken) {
    return decryptSecret(racedToken);
  }

  throw new Error("Failed to issue handoff token");
}

export async function consumeValidatedHandoffToken(
  rawToken: string
): Promise<string | null> {
  const tokenHash = sha256Hex(rawToken);
  return consumeHandoffToken(tokenHash);
}
