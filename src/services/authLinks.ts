import { config } from "../config";
import { setOAuthLinkToken } from "../db/users";
import { randomOpaqueToken, sha256Hex } from "./crypto";
import { sendSms } from "./twilio";

export async function issueOAuthLink(phoneNumber: string): Promise<string> {
  const normalizedBaseUrl = config.BASE_URL.replace(/\/+$/, "");
  const rawToken = randomOpaqueToken(24);
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

  await setOAuthLinkToken(phoneNumber, tokenHash, expiresAt);

  return `${normalizedBaseUrl}/auth?token=${encodeURIComponent(rawToken)}`;
}

export async function sendOAuthLinkSms(
  phoneNumber: string,
  reason: "onboarding" | "reauth" = "onboarding"
): Promise<void> {
  const authUrl = await issueOAuthLink(phoneNumber);

  const body =
    reason === "reauth"
      ? `Your calendar connection expired. Reconnect securely: ${authUrl} (expires in 15 minutes)`
      : `Connect your Google Calendar securely: ${authUrl} (link expires in 15 minutes)`;

  await sendSms(phoneNumber, body);
}
