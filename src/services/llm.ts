import Anthropic from "@anthropic-ai/sdk";
import { config } from "../config";
import { calendarToolDefinitions } from "../tools/definitions";
import { ConversationSession } from "../store/types";
import { CalendarService, ReauthRequiredError } from "./calendar";
import {
  isRetriableHttpError,
  withRetry,
  withTimeout,
} from "./retry";

const MODEL = "claude-sonnet-4-5-20250929";
const MAX_HISTORY_MESSAGES = 40;
const WRITE_TOOLS = new Set(["create_event", "update_event", "delete_event"]);

type ToolUseBlock = {
  id: string;
  name: string;
  input: Record<string, unknown>;
  type: "tool_use";
};

function buildSystemPrompt(timezone: string, isFirstTurn: boolean): string {
  const lines = [
    "You are a helpful voice-based calendar assistant. The user is calling you on the phone to manage their Google Calendar.",
    "",
    "Keep responses short and conversational. Aim for one or two sentences.",
    "Read back key details for confirmation before creating or modifying events.",
    "",
    "When scheduling, extract title, date/time, and duration.",
    "Default duration is 30 minutes if user doesn't provide one.",
    "Ask concise follow-up questions when required fields are missing.",
    "",
    "If the user references existing events, call list_events first to resolve event IDs.",
    "If any tool fails, explain simply and suggest a concrete next step.",
    "",
    `Current date/time: ${new Date().toISOString()}`,
    `User's calendar timezone: ${timezone}`,
  ];

  if (isFirstTurn) {
    lines.push(
      "",
      `The user's Google Calendar is set to ${timezone}. On your first response, briefly confirm this is still correct (e.g. "Just checking — are you still in Pacific time?"). If the user says they're in a different timezone, use that timezone for all scheduling in this call. Keep the confirmation very brief and natural — weave it into your greeting or first reply, don't make it a separate question.`
    );
  }

  return lines.join("\n");
}

function extractAssistantText(response: Anthropic.Messages.Message, endCall = false): string {
  const text = response.content
    .filter((block) => block.type === "text")
    .map((block) => block.text.trim())
    .filter(Boolean)
    .join(" ")
    .trim();

  if (text) return text;

  return endCall
    ? "Goodbye! Have a great day."
    : "I can help with that. What would you like to do next?";
}

async function callAnthropic(
  anthropic: Anthropic,
  payload: Anthropic.Messages.MessageCreateParamsNonStreaming
): Promise<Anthropic.Messages.Message> {
  const apiCall = withRetry(
    async () => anthropic.messages.create(payload),
    {
      attempts: 3,
      baseDelayMs: 200,
      maxDelayMs: 1200,
      shouldRetry: isRetriableHttpError,
    }
  );

  return withTimeout(apiCall, config.MAX_TURN_TIMEOUT_MS, "Anthropic response");
}

export function isWriteTool(toolName: string): boolean {
  return WRITE_TOOLS.has(toolName);
}

export function createDryRunToolResult(
  toolName: string,
  input: Record<string, unknown>
): unknown {
  switch (toolName) {
    case "create_event":
      return {
        id: "dry_run_fake_id",
        title: input.title,
        start: { dateTime: input.start_time },
        end: { dateTime: input.end_time },
        html_link: "https://calendar.google.com (dry run)",
      };
    case "update_event":
      return {
        id: input.event_id,
        title: input.title ?? "(unchanged)",
        start: input.start_time ? { dateTime: input.start_time } : { dateTime: "(unchanged)" },
        end: input.end_time ? { dateTime: input.end_time } : { dateTime: "(unchanged)" },
        html_link: "https://calendar.google.com (dry run)",
      };
    case "delete_event":
      return {
        deleted: true,
        event_id: input.event_id,
      };
    default:
      return { error: `Unsupported tool: ${toolName}` };
  }
}

export class LlmService {
  private readonly anthropic: Anthropic;

  constructor() {
    this.anthropic = new Anthropic({ apiKey: config.ANTHROPIC_API_KEY });
  }

  async processUserInput(
    session: ConversationSession,
    transcript: string,
    calendarService: CalendarService
  ): Promise<{ text: string; updatedSession: ConversationSession; endCall: boolean }> {
    const turnStartedAt = Date.now();
    const isFirstTurn = session.history.length === 0;
    const history = [...session.history];

    history.push({
      role: "user",
      content: transcript,
    });

    let response = await callAnthropic(this.anthropic, {
      model: MODEL,
      max_tokens: 512,
      system: buildSystemPrompt(session.timezone, isFirstTurn),
      messages: history as Anthropic.Messages.MessageParam[],
      tools: calendarToolDefinitions as unknown as Anthropic.Messages.Tool[],
    });

    let loopCount = 0;
    let endCall = false;

    while (response.stop_reason === "tool_use" && loopCount < config.MAX_TOOL_LOOP_ROUNDS) {
      loopCount += 1;

      history.push({
        role: "assistant",
        content: response.content,
      });

      const toolUseBlocks = response.content.filter(
        (block): block is ToolUseBlock => block.type === "tool_use"
      );

      const toolResults: Array<{
        type: "tool_result";
        tool_use_id: string;
        content: string;
      }> = [];

      for (const toolUse of toolUseBlocks) {
        if (toolUse.name === "end_call") {
          endCall = true;
        }

        const cachedResult = session.toolResultCache[toolUse.id];

        if (cachedResult) {
          toolResults.push({
            type: "tool_result",
            tool_use_id: toolUse.id,
            content: cachedResult,
          });
          continue;
        }

        const result = await this.executeToolCall(
          toolUse.name,
          toolUse.input,
          session.phoneNumber,
          calendarService
        );

        const serializedResult = JSON.stringify(result);
        session.toolResultCache[toolUse.id] = serializedResult;

        toolResults.push({
          type: "tool_result",
          tool_use_id: toolUse.id,
          content: serializedResult,
        });
      }

      history.push({
        role: "user",
        content: toolResults,
      });

      response = await callAnthropic(this.anthropic, {
        model: MODEL,
        max_tokens: 512,
        system: buildSystemPrompt(session.timezone, isFirstTurn),
        messages: history as Anthropic.Messages.MessageParam[],
        tools: calendarToolDefinitions as unknown as Anthropic.Messages.Tool[],
      });
    }

    if (response.stop_reason === "tool_use") {
      const text =
        "I hit an internal processing limit on that request. Could you rephrase it in one step?";

      history.push({
        role: "assistant",
        content: text,
      });

      const updatedSession: ConversationSession = {
        ...session,
        history: history.slice(-MAX_HISTORY_MESSAGES),
        updatedAt: new Date().toISOString(),
      };

      return {
        text,
        updatedSession,
        endCall: false,
      };
    }

    const assistantText = extractAssistantText(response, endCall);

    history.push({
      role: "assistant",
      content: response.content,
    });

    const elapsedMs = Date.now() - turnStartedAt;
    if (elapsedMs > config.LATENCY_TARGETS_MS.P95) {
      console.warn(
        `Turn exceeded p95 target: ${elapsedMs}ms (target ${config.LATENCY_TARGETS_MS.P95}ms)`
      );
    }

    const updatedSession: ConversationSession = {
      ...session,
      history: history.slice(-MAX_HISTORY_MESSAGES),
      updatedAt: new Date().toISOString(),
    };

    return {
      text: assistantText,
      updatedSession,
      endCall,
    };
  }

  private dryRunIntercept(toolName: string, input: Record<string, unknown>): unknown {
    console.log(`[DRY_RUN] ${toolName} called with:`, JSON.stringify(input, null, 2));
    return createDryRunToolResult(toolName, input);
  }

  private async executeToolCall(
    toolName: string,
    input: Record<string, unknown>,
    phoneNumber: string,
    calendarService: CalendarService
  ): Promise<unknown> {
    if (config.DRY_RUN && isWriteTool(toolName)) {
      return this.dryRunIntercept(toolName, input);
    }

    try {
      switch (toolName) {
        case "create_event": {
          return calendarService.createEvent(phoneNumber, {
            title: String(input.title ?? ""),
            start_time: String(input.start_time ?? ""),
            end_time: String(input.end_time ?? ""),
            description:
              typeof input.description === "string"
                ? input.description
                : undefined,
          });
        }
        case "list_events": {
          return calendarService.listEvents(phoneNumber, {
            start_date: String(input.start_date ?? ""),
            end_date: String(input.end_date ?? ""),
          });
        }
        case "update_event": {
          return calendarService.updateEvent(phoneNumber, {
            event_id: String(input.event_id ?? ""),
            title: typeof input.title === "string" ? input.title : undefined,
            start_time:
              typeof input.start_time === "string"
                ? input.start_time
                : undefined,
            end_time:
              typeof input.end_time === "string" ? input.end_time : undefined,
            description:
              typeof input.description === "string"
                ? input.description
                : undefined,
          });
        }
        case "delete_event": {
          return calendarService.deleteEvent(phoneNumber, String(input.event_id ?? ""));
        }
        case "end_call": {
          return { status: "ending_call" };
        }
        default:
          return {
            error: `Unsupported tool: ${toolName}`,
          };
      }
    } catch (error) {
      if (error instanceof ReauthRequiredError) {
        throw error;
      }
      return {
        error: error instanceof Error ? error.message : "Unknown tool error",
      };
    }
  }
}
