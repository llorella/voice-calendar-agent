import twilio from "twilio";
import type { Request } from "express";
import { config } from "../config";

export const twilioClient = twilio(
  config.TWILIO_ACCOUNT_SID,
  config.TWILIO_AUTH_TOKEN
);

function normalizeBaseUrlPath(path: string): string {
  if (!path.startsWith("/")) {
    return `/${path}`;
  }
  return path;
}

export function validateTwilioRequest(req: Request): boolean {
  const signature = req.header("x-twilio-signature");
  if (!signature) {
    return false;
  }

  const url = `${config.BASE_URL}${normalizeBaseUrlPath(req.originalUrl)}`;

  return twilio.validateRequest(
    config.TWILIO_AUTH_TOKEN,
    signature,
    url,
    req.body as Record<string, unknown>
  );
}

export async function sendSms(to: string, body: string): Promise<void> {
  await twilioClient.messages.create({
    from: config.TWILIO_PHONE_NUMBER,
    to,
    body,
  });
}
