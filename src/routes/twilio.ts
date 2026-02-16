import { type Response, Router } from "express";
import { config } from "../config";
import { findUserByPhone } from "../db/users";
import { recordWebhookDelivery } from "../db/webhooks";
import { ReauthRequiredError, type CalendarService } from "../services/calendar";
import { issueHandoffToken } from "../services/handoff";
import { validateTwilioRequest } from "../services/twilio";
import {
  buildConversationRelayTwiml,
  buildOnboardingTwiml,
  buildReauthTwiml,
} from "../utils/twiml";
import type { ConversationStore } from "../store/types";

function toWebSocketUrl(baseUrl: string): string {
  const normalizedBase = baseUrl.replace(/\/+$/, "");

  if (normalizedBase.startsWith("https://")) {
    return `${normalizedBase.replace("https://", "wss://")}/conversation`;
  }

  if (normalizedBase.startsWith("http://")) {
    return `${normalizedBase.replace("http://", "ws://")}/conversation`;
  }

  return `wss://${normalizedBase}/conversation`;
}

function textXml(res: Response, xml: string) {
  res.type("text/xml");
  res.send(xml);
}

export function createTwilioRouter(deps: {
  conversationStore: ConversationStore;
  calendarService: CalendarService;
}): Router {
  const router = Router();

  router.post("/voice", async (req, res, next) => {
    try {
      if (!validateTwilioRequest(req)) {
        res.status(403).send("Invalid Twilio signature");
        return;
      }

      const phoneNumber = String(req.body.From ?? "").trim();
      const callSid = String(req.body.CallSid ?? "").trim();

      if (!phoneNumber || !callSid) {
        res.status(400).send("Missing From or CallSid");
        return;
      }

      const isFirstDelivery = await recordWebhookDelivery(`voice:${callSid}`);
      if (!isFirstDelivery) {
        console.warn(`[TWILIO] duplicate /voice delivery for CallSid ${callSid}`);
      }
      const user = await findUserByPhone(phoneNumber);

      const registerUrl = `${config.BASE_URL.replace(/\/+$/, "")}/register`;

      if (!user || !user.google_refresh_token_enc) {
        textXml(res, buildOnboardingTwiml(registerUrl));
        return;
      }

      try {
        await deps.calendarService.getUserTimezone(phoneNumber);
      } catch (error) {
        if (!(error instanceof ReauthRequiredError)) {
          throw error;
        }

        textXml(res, buildReauthTwiml(registerUrl));
        return;
      }

      const handoffToken = await issueHandoffToken(phoneNumber, callSid);
      const twiml = buildConversationRelayTwiml({
        websocketUrl: toWebSocketUrl(config.BASE_URL),
        sessionToken: handoffToken,
        welcomeGreeting: "Hey, welcome back. What can I help you with?",
      });

      textXml(res, twiml);
    } catch (error) {
      next(error);
    }
  });

  router.post("/status", async (req, res, next) => {
    try {
      if (!validateTwilioRequest(req)) {
        res.status(403).send("Invalid Twilio signature");
        return;
      }

      const callSid = String(req.body.CallSid ?? "").trim();
      const callStatus = String(req.body.CallStatus ?? "unknown").trim();

      if (!callSid) {
        res.status(400).send("Missing CallSid");
        return;
      }

      const isFirstDelivery = await recordWebhookDelivery(
        `status:${callSid}:${callStatus}`
      );

      if (!isFirstDelivery) {
        res.status(200).send("ok");
        return;
      }

      if (
        ["completed", "busy", "failed", "no-answer", "canceled"].includes(
          callStatus
        )
      ) {
        await deps.conversationStore.delete(callSid);
      }

      res.status(200).send("ok");
    } catch (error) {
      next(error);
    }
  });

  return router;
}
