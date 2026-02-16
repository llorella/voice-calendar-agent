import { WebSocket } from "ws";
import type { ConversationStore, ConversationSession } from "../store/types";
import { LlmService } from "../services/llm";
import { CalendarService, ReauthRequiredError } from "../services/calendar";
import { consumeValidatedHandoffToken } from "../services/handoff";
import { config } from "../config";

type RawMessage = {
  type?: string;
  [key: string]: unknown;
};

function safeParseJson(value: string): RawMessage | null {
  try {
    return JSON.parse(value) as RawMessage;
  } catch {
    return null;
  }
}

function findString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function extractCallSid(message: RawMessage): string | null {
  return (
    findString(message.callSid) ??
    findString((message.call as Record<string, unknown> | undefined)?.sid) ??
    findString((message.setup as Record<string, unknown> | undefined)?.callSid) ??
    findString((message.data as Record<string, unknown> | undefined)?.callSid)
  );
}

function extractSessionToken(message: RawMessage): string | null {
  const customParams =
    (message.customParameters as Record<string, unknown> | undefined) ??
    (message.custom_parameters as Record<string, unknown> | undefined) ??
    ((message.setup as Record<string, unknown> | undefined)?.customParameters as
      | Record<string, unknown>
      | undefined) ??
    ((message.data as Record<string, unknown> | undefined)?.customParameters as
      | Record<string, unknown>
      | undefined);

  if (!customParams) {
    return null;
  }

  return findString(customParams.sessionToken);
}

function extractPromptText(message: RawMessage): string | null {
  return (
    findString(message.prompt) ??
    findString(message.transcript) ??
    findString(message.voicePrompt) ??
    findString(message.text) ??
    findString((message.data as Record<string, unknown> | undefined)?.transcript)
  );
}

function sendText(ws: WebSocket, text: string): void {
  ws.send(
    JSON.stringify({
      type: "text",
      token: text,
      last: true,
    })
  );
}

function sendAndClose(ws: WebSocket, text: string): void {
  sendText(ws, text);
  // Give Twilio time to process the TTS before closing
  setTimeout(() => ws.close(), 5_000);
}

export function createConversationWebSocketHandler(deps: {
  conversationStore: ConversationStore;
  llmService: LlmService;
  calendarService: CalendarService;
}) {
  return function handleConnection(ws: WebSocket): void {
    let callSid: string | null = null;
    let phoneNumber: string | null = null;
    let ending = false;

    const setupGuard = setTimeout(() => {
      if (!callSid) {
        sendAndClose(ws, "Session setup timed out. Please call again.");
      }
    }, 8_000);

    let queue = Promise.resolve();

    ws.on("message", (raw) => {
      queue = queue
        .then(async () => {
          const payload = safeParseJson(String(raw));

          if (!payload || !payload.type) {
            return;
          }

          if (payload.type === "setup") {
            console.log("[WS] setup message received");
            const incomingCallSid = extractCallSid(payload);
            const sessionToken = extractSessionToken(payload);

            if (!incomingCallSid || !sessionToken) {
              console.warn("[WS] setup missing callSid or sessionToken");
              sendAndClose(ws, "Session validation failed. Please call again.");
              return;
            }

            const resolvedPhone = await consumeValidatedHandoffToken(sessionToken);

            if (!resolvedPhone) {
              console.warn("[WS] handoff token invalid or expired");
              sendAndClose(ws, "Session expired. Please call again.");
              return;
            }

            callSid = incomingCallSid;
            phoneNumber = resolvedPhone;
            console.log(`[WS] session established: callSid=${callSid}, phone=${phoneNumber}`);

            let timezone = "UTC";
            try {
              timezone = await deps.calendarService.getUserTimezone(phoneNumber);
            } catch {
              timezone = "UTC";
            }
            console.log(`[WS] timezone resolved: ${timezone}`);

            const now = new Date().toISOString();
            const session: ConversationSession = {
              callSid,
              phoneNumber,
              timezone,
              history: [],
              toolResultCache: {},
              createdAt: now,
              updatedAt: now,
            };

            await deps.conversationStore.upsert(session);
            clearTimeout(setupGuard);
            return;
          }

          if (payload.type === "prompt") {
            if (ending) {
              return;
            }

            if (!callSid || !phoneNumber) {
              sendAndClose(ws, "Session was not initialized. Please call again.");
              return;
            }

            const transcript = extractPromptText(payload);
            if (!transcript) {
              return;
            }

            console.log(`[WS] prompt: "${transcript}"`);

            const session = await deps.conversationStore.get(callSid);
            if (!session) {
              console.warn("[WS] session not found in store");
              sendAndClose(ws, "Session expired. Please call again.");
              return;
            }

            try {
              const startMs = Date.now();
              const result = await deps.llmService.processUserInput(
                session,
                transcript,
                deps.calendarService
              );

              console.log(`[WS] response (${Date.now() - startMs}ms): "${result.text}"${result.endCall ? " [END_CALL]" : ""}`);
              await deps.conversationStore.upsert(result.updatedSession);

              if (result.endCall) {
                ending = true;
                sendAndClose(ws, result.text);
                return;
              }

              sendText(ws, result.text);
            } catch (error) {
              if (error instanceof ReauthRequiredError) {
                const registerUrl = `${config.BASE_URL.replace(/\/+$/, "")}/register`;
                sendAndClose(
                  ws,
                  `Your Google Calendar connection needs to be refreshed. Please visit ${registerUrl} to reconnect, then call back.`
                );
                return;
              }

              console.error("[WS] failed processing prompt", error);
              sendText(
                ws,
                "I ran into a temporary issue. Please try that again in a moment."
              );
            }

            return;
          }

          if (payload.type === "end") {
            if (callSid) {
              await deps.conversationStore.delete(callSid);
            }
            ws.close();
          }
        })
        .catch(async (error) => {
          console.error("[WS] unhandled message error", error);
          if (callSid) {
            await deps.conversationStore.delete(callSid);
          }
          ws.close();
        });
    });

    ws.on("close", () => {
      clearTimeout(setupGuard);
      if (callSid) {
        void deps.conversationStore.delete(callSid);
      }
    });

    ws.on("error", (error) => {
      console.error("Conversation WebSocket error", error);
    });
  };
}
