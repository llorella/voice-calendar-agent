# Voice Agent Calendar Assistant — Technical Spec

## Overview

A voice-powered calendar assistant accessible via phone call. Users dial a Twilio number, authenticate via SMS-based Google OAuth on first use, and then interact with a real-time conversational agent that can create, read, update, and delete events on their Google Calendar.

The voice layer uses Twilio ConversationRelay, which handles speech-to-text and text-to-speech and communicates with our server over WebSocket. The server orchestrates an agentic loop between Claude and the Google Calendar API.

---

## User Flows

### Flow 1: First-Time Caller (Onboarding)

1. User calls Twilio number.
2. Twilio sends incoming call webhook to server.
3. Server looks up phone number in DB — no match found.
4. Server responds with TwiML:
   - `<Say>`: "Hi! Looks like this is your first time calling. I just sent you a text with a link to connect your Google Calendar. Once you've done that, call me back and we'll get started."
   - `<Hangup>`
5. Server simultaneously sends an SMS via Twilio containing a secure OAuth link: `https://yourdomain.com/auth?token=<short-lived-random-token>`
6. User clicks link → redirected to Google OAuth consent screen.
7. User grants calendar access → Google redirects to callback URL with an auth code.
8. Server exchanges auth code for access + refresh tokens.
9. Server stores refresh token in DB, keyed by phone number.
10. User sees a success page: "You're all set! Call the number again to start using your calendar assistant."

### Flow 2: Returning Caller (Agent Conversation)

1. User calls Twilio number.
2. Twilio sends incoming call webhook to server.
3. Server looks up phone number — match found, refresh token exists.
4. Server responds with TwiML that initiates a ConversationRelay WebSocket session:
   - `<Connect><ConversationRelay url="wss://yourdomain.com/conversation" ...>`
5. Twilio opens a WebSocket connection to the server.
6. Server sends an initial greeting: "Hey, welcome back. What can I help you with?"
7. User speaks. Twilio handles STT and sends the transcript to the server as a text message over the WebSocket.
8. Server sends transcript + conversation context to Claude with tool definitions.
9. Claude responds with either:
   - Tool calls (e.g., `list_events` → `update_event`) → server executes against Google Calendar API → returns results to Claude → Claude formulates a natural language response.
   - A direct text response (clarification, confirmation, etc.).
10. Server sends Claude's response back over the WebSocket. Twilio handles TTS and plays it to the caller.
11. Loop continues (back to step 7) until the user says goodbye or hangs up.
12. On disconnect, server cleans up the in-memory conversation history for that session.

### Flow 3: Returning Caller Without Valid Token

1. Same as Flow 2, but when server tries to use the stored refresh token, Google returns an error (token revoked, expired, etc.).
2. Server sends a message over the WebSocket asking the user to re-authenticate, sends a new OAuth SMS, and ends the call.
3. Effectively re-enters Flow 1.

---

## Architecture

```
┌─────────────┐    webhook (HTTP)     ┌──────────────────────┐
│   Twilio     │ ───────────────────► │   Express Server      │
│  (Phone/SMS) │ ◄─────────────────── │   (Node.js + ws)      │
│              │    TwiML              │                       │
│              │                       │  ┌─────────────────┐  │
│              │  ConversationRelay    │  │  Call Router     │  │
│              │ ◄──── WebSocket ────► │  │  (new/returning) │  │
│              │  (text in/out, Twilio │  └────────┬────────┘  │
│              │   handles STT + TTS) │           │           │
└─────────────┘                       │  ┌────────▼────────┐  │     ┌──────────────┐
                                      │  │  LLM Service    │  │ ──► │ Anthropic    │
                                      │  │  (agentic tool  │  │ ◄── │ Claude API   │
                                      │  │   call loop)    │  │     │ (Sonnet 4.5) │
                                      │  └────────┬────────┘  │     └──────────────┘
                                      │           │           │
                                      │  ┌────────▼────────┐  │     ┌──────────────┐
                                      │  │  Calendar       │  │ ──► │ Google Cal   │
                                      │  │  Service        │  │ ◄── │ API          │
                                      │  └─────────────────┘  │     └──────────────┘
                                      │                       │
                                      │  ┌─────────────────┐  │
                                      │  │  Postgres       │  │
                                      │  │  (users +       │  │
                                      │  │   tokens)       │  │
                                      │  └─────────────────┘  │
                                      └──────────────────────┘
```

---

## Voice Layer: Twilio ConversationRelay

ConversationRelay is a Twilio feature that manages the speech-to-text and text-to-speech pipeline. It connects to our server via WebSocket and exchanges **text messages**, so our server never deals with raw audio.

### How It Works

1. When a returning caller connects, the server responds with TwiML containing a `<Connect><ConversationRelay>` verb pointing to our WebSocket endpoint.
2. Twilio opens a WebSocket connection to the server.
3. Twilio streams the caller's speech through its STT engine and sends transcripts as JSON messages to the server.
4. The server processes the transcript (through the LLM) and sends a text response back over the WebSocket.
5. Twilio converts the text to speech via its TTS engine and plays it to the caller.

### Key Benefits Over `<Gather>`

- **Low latency**: ~250–500ms median response time vs. 2–4s with `<Gather>`.
- **Natural interruptions**: ConversationRelay handles barge-in — if the user starts talking while TTS is playing, it stops playback and processes the new input.
- **No HTTP timeout pressure**: WebSocket is persistent, so there's no 15-second TwiML response deadline. The agentic tool loop can take as long as it needs.
- **Simpler conversation model**: Text in, text out over a single persistent connection — no callback URL juggling.

### ConversationRelay WebSocket Messages

**Inbound (from Twilio):**
- `setup` — Connection established, includes `callSid` and session metadata.
- `prompt` — User's transcribed speech.
- `interrupt` — User interrupted the assistant mid-response.
- `dtmf` — Keypad input.
- `end` — Call ended.

**Outbound (to Twilio):**
- `{ "type": "text", "token": "..." }` — Streamed text for TTS playback. Supports token-by-token streaming for lowest perceived latency.
- `{ "type": "end" }` — Signal end of response.

### ConversationRelay Configuration

The `<ConversationRelay>` TwiML verb accepts configuration for STT/TTS providers:

```xml
<Connect>
  <ConversationRelay
    url="wss://yourdomain.com/conversation"
    ttsProvider="google"
    voice="en-US-Journey-F"
    transcriptionProvider="deepgram"
    language="en-US"
    welcomeGreeting="Hey, welcome back. What can I help you with?"
  />
</Connect>
```

---

## API Endpoints

### `POST /twilio/voice` — Incoming Call Webhook

Twilio sends this when someone calls the number. All incoming requests are validated using Twilio's request signature verification.

- Extract `From` (caller's phone number) from request body.
- Look up phone number in DB.
- **If not found** → return onboarding TwiML (`<Say>` + `<Hangup>`), send OAuth SMS with a short-lived auth token.
- **If found** → return TwiML with `<Connect><ConversationRelay>` pointing to the WebSocket endpoint, passing the phone number as a custom parameter.

### `WSS /conversation` — ConversationRelay WebSocket

Persistent WebSocket connection for a single phone call session.

- On `setup` message: extract `callSid` and caller info, initialize conversation history, fetch user's timezone from Google Calendar API.
- On `prompt` message: run the transcript through the agentic LLM loop, send the response back as text.
- On `end` message: clean up in-memory conversation history.
- On error / disconnect: clean up resources.

### `GET /auth` — OAuth Initiation

- Query param: `token` (short-lived random token, not raw phone number).
- Look up token in DB — validate it exists and hasn't expired (15-minute TTL).
- Render a simple page with a "Connect Google Calendar" button.
- Button click redirects to Google OAuth consent URL with `state` param containing the token.

### `GET /auth/callback` — OAuth Callback

- Google redirects here with `code` and `state` params.
- Look up the auth token from `state` to resolve the phone number.
- Exchange code for access + refresh tokens.
- Store tokens in DB keyed to the phone number.
- Invalidate the auth token.
- Render a success page: "You're all set! Call the number again to start using your calendar assistant."

### `POST /twilio/status` — Call Status Webhook

- Twilio sends this when a call ends.
- Clean up any in-memory conversation history for the `CallSid` (backup to WebSocket `end` event).

---

## Data Model

### `users` table

| Column               | Type         | Notes                                       |
|----------------------|--------------|---------------------------------------------|
| id                   | UUID (PK)    | Auto-generated                              |
| phone_number         | VARCHAR(20)  | E.164 format, unique, indexed               |
| google_refresh_token | TEXT         | Nullable until OAuth completes              |
| google_access_token  | TEXT         | Short-lived, cached to avoid re-fetching    |
| token_expires_at     | TIMESTAMP    | When the cached access token expires        |
| auth_token           | VARCHAR(64)  | Short-lived token for secure OAuth link     |
| auth_token_expires_at| TIMESTAMP    | 15-minute TTL from generation               |
| created_at           | TIMESTAMP    | Default now()                               |
| updated_at           | TIMESTAMP    | Updated on token refresh                    |

One table. The `auth_token` columns are reused each time a new OAuth link needs to be sent (overwritten, not accumulated).

---

## LLM Integration

### Model

Anthropic Claude Sonnet 4.5 via the `@anthropic-ai/sdk` TypeScript package. Sonnet is the right tradeoff for voice: fast enough for conversational latency, strong at tool calling, cost-effective.

### System Prompt

```
You are a helpful voice-based calendar assistant. The user is calling you on
the phone to manage their Google Calendar.

Keep responses SHORT and conversational — this is a phone call, not a chat.
Aim for 1-2 sentences max per response. Read back key details for confirmation
before creating or modifying events.

When the user asks to schedule something, extract:
- Event title
- Date and time (resolve relative dates like "tomorrow" or "next Tuesday"
  against the current date/time provided below)
- Duration (default to 30 minutes if not specified)

If any required info is missing, ask for it naturally.

When the user refers to an existing event by description (e.g., "move my 2pm
meeting"), use list_events to find it first, then use update_event or
delete_event with the resolved event ID.

If a tool call fails, explain the issue to the user simply and suggest what
they can do (e.g., "I couldn't find that event — could you be more specific?").

Current date/time: {injected at runtime}
User's timezone: {fetched from Google Calendar settings}
```

### Tool Definitions (Anthropic Format)

#### `create_event`

```json
{
  "name": "create_event",
  "description": "Create a new event on the user's Google Calendar",
  "input_schema": {
    "type": "object",
    "properties": {
      "title": {
        "type": "string",
        "description": "The title/name of the event"
      },
      "start_time": {
        "type": "string",
        "description": "ISO 8601 datetime for event start"
      },
      "end_time": {
        "type": "string",
        "description": "ISO 8601 datetime for event end"
      },
      "description": {
        "type": "string",
        "description": "Optional description or notes for the event"
      }
    },
    "required": ["title", "start_time", "end_time"]
  }
}
```

#### `list_events`

```json
{
  "name": "list_events",
  "description": "List upcoming events from the user's Google Calendar within a date range",
  "input_schema": {
    "type": "object",
    "properties": {
      "start_date": {
        "type": "string",
        "description": "ISO 8601 datetime for range start"
      },
      "end_date": {
        "type": "string",
        "description": "ISO 8601 datetime for range end"
      }
    },
    "required": ["start_date", "end_date"]
  }
}
```

#### `update_event`

```json
{
  "name": "update_event",
  "description": "Update an existing event on the user's Google Calendar. Use list_events first to find the event ID if the user refers to an event by description.",
  "input_schema": {
    "type": "object",
    "properties": {
      "event_id": {
        "type": "string",
        "description": "The Google Calendar event ID to update"
      },
      "title": { "type": "string", "description": "New title for the event" },
      "start_time": { "type": "string", "description": "New ISO 8601 start time" },
      "end_time": { "type": "string", "description": "New ISO 8601 end time" },
      "description": { "type": "string", "description": "New description" }
    },
    "required": ["event_id"]
  }
}
```

#### `delete_event`

```json
{
  "name": "delete_event",
  "description": "Delete an event from the user's Google Calendar. Use list_events first to find the event ID if the user refers to an event by description.",
  "input_schema": {
    "type": "object",
    "properties": {
      "event_id": {
        "type": "string",
        "description": "The Google Calendar event ID to delete"
      }
    },
    "required": ["event_id"]
  }
}
```

### Agentic Tool Call Loop

This is the core orchestration logic. The loop runs inside the WebSocket handler for each user turn.

```typescript
async function processUserInput(
  transcript: string,
  callSid: string,
  phoneNumber: string
): Promise<string> {
  const history = conversationStore.get(callSid) || [];

  // Add user message
  history.push({ role: "user", content: transcript });

  // Call Claude with history + tools
  let response = await anthropic.messages.create({
    model: "claude-sonnet-4-5-20250929",
    max_tokens: 512,
    system: buildSystemPrompt(timezone, currentTime),
    messages: history,
    tools: calendarToolDefinitions,
  });

  // Handle tool calls — may loop multiple rounds
  // (e.g., list_events to find an ID, then update_event with that ID)
  while (response.stop_reason === "tool_use") {
    // Extract tool use blocks from the response
    const toolUseBlocks = response.content.filter(
      (block) => block.type === "tool_use"
    );

    // Add assistant's full response (text + tool_use blocks) to history
    history.push({ role: "assistant", content: response.content });

    // Execute each tool and collect results
    const toolResults = [];
    for (const toolUse of toolUseBlocks) {
      const result = await executeToolCall(
        toolUse.name,
        toolUse.input,
        phoneNumber
      );
      toolResults.push({
        type: "tool_result",
        tool_use_id: toolUse.id,
        content: JSON.stringify(result),
      });
    }

    // Add tool results to history
    history.push({ role: "user", content: toolResults });

    // Call Claude again with tool results
    response = await anthropic.messages.create({
      model: "claude-sonnet-4-5-20250929",
      max_tokens: 512,
      system: buildSystemPrompt(timezone, currentTime),
      messages: history,
      tools: calendarToolDefinitions,
    });
  }

  // Extract final text response
  const textBlocks = response.content.filter((block) => block.type === "text");
  const assistantMessage = textBlocks.map((b) => b.text).join(" ");
  history.push({ role: "assistant", content: response.content });
  conversationStore.set(callSid, history);

  return assistantMessage;
}
```

### Conversation Context Management

- Use Twilio's `CallSid` (provided in the ConversationRelay `setup` message) as the session key.
- Store conversation history in-memory (`Map<string, Message[]>`) — it only needs to last the duration of a single call.
- On each turn, append the user's transcript and the assistant's response.
- Pass the full history to Claude on each turn.
- Clean up on WebSocket `end` event or call status webhook.

No need to persist conversation history across calls.

### Error Handling in the Agent Loop

- If a tool call throws (Google API error, network issue, etc.), return the error as a tool result so Claude can explain it naturally: `{ "error": "Could not create event: calendar API returned 409 conflict" }`.
- If Google returns a 401 (invalid token), attempt a token refresh using the stored refresh token. If that also fails, inform the user they need to re-authenticate and trigger Flow 3.
- Set a max tool loop iteration count (e.g., 5 rounds) to prevent runaway loops.

---

## Security

### Twilio Webhook Validation

All incoming HTTP requests from Twilio (`/twilio/voice`, `/twilio/status`) are validated using Twilio's request signature verification (`twilio.validateRequest()`). This ensures only Twilio can trigger these endpoints.

### Secure OAuth Links

OAuth SMS links use a short-lived random token (`crypto.randomUUID()`) instead of the raw phone number. The token is stored in the DB with a 15-minute TTL. This prevents anyone who intercepts or guesses the URL from linking an arbitrary Google account to a phone number.

### Google OAuth Scope

The only scope requested is `https://www.googleapis.com/auth/calendar` — full calendar access. This is the minimum needed for CRUD operations on events.

---

## Third-Party Services

| Service     | Purpose                                        | Details                                           |
|-------------|------------------------------------------------|---------------------------------------------------|
| Twilio      | Phone number, voice calls, SMS, ConversationRelay (STT + TTS) | Pay-as-you-go (~$1/mo for number + per-minute voice + per-message SMS) |
| Anthropic   | LLM for intent parsing, tool orchestration, response generation | API, Claude Sonnet 4.5 |
| Google Cloud| Calendar API + OAuth 2.0                       | Free tier                                         |
| Railway     | Server hosting (Node.js) + managed Postgres    | Hobby tier                                        |

### Google Cloud Setup

1. Create a project in Google Cloud Console.
2. Enable the Google Calendar API.
3. Create OAuth 2.0 credentials (web application type).
4. Set authorized redirect URI to `https://yourdomain.com/auth/callback`.
5. Scopes needed: `https://www.googleapis.com/auth/calendar`

### Twilio Setup

1. Buy a phone number with voice and SMS capabilities.
2. Configure the voice webhook URL to `https://yourdomain.com/twilio/voice` (HTTP POST).
3. Configure the call status webhook URL to `https://yourdomain.com/twilio/status`.
4. ConversationRelay requires the Twilio account to have the feature enabled (available on standard accounts).

### Railway Setup

1. Create a new project with a Node.js service + Postgres plugin.
2. Railway provides a `DATABASE_URL` environment variable automatically.
3. Railway provides HTTPS with auto-SSL on `*.up.railway.app` domains.
4. Set all other environment variables in the Railway dashboard.

---

## Project Structure

```
voice-calendar-agent/
├── src/
│   ├── index.ts                 # Express + WebSocket server setup
│   ├── config.ts                # Environment variables, constants
│   ├── routes/
│   │   ├── twilio.ts            # POST /twilio/voice, POST /twilio/status
│   │   └── auth.ts              # GET /auth, GET /auth/callback
│   ├── websocket/
│   │   └── conversation.ts      # WebSocket handler for ConversationRelay
│   ├── services/
│   │   ├── llm.ts               # Claude agentic tool call loop
│   │   ├── calendar.ts          # Google Calendar API wrapper (CRUD + timezone)
│   │   └── twilio.ts            # SMS sending, webhook validation helpers
│   ├── tools/
│   │   └── definitions.ts       # Tool schemas (Anthropic format)
│   ├── db/
│   │   ├── client.ts            # Postgres connection
│   │   └── users.ts             # User CRUD + auth token operations
│   └── utils/
│       └── twiml.ts             # TwiML response builders
├── .env                         # Secrets (not committed)
├── package.json
├── tsconfig.json
└── Dockerfile                   # For Railway deployment
```

---

## Environment Variables

```
# Twilio
TWILIO_ACCOUNT_SID=
TWILIO_AUTH_TOKEN=
TWILIO_PHONE_NUMBER=

# Anthropic
ANTHROPIC_API_KEY=

# Google OAuth
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_REDIRECT_URI=https://yourdomain.com/auth/callback

# Database
DATABASE_URL=postgresql://user:pass@host:5432/voiceagent

# App
BASE_URL=https://yourdomain.com
PORT=3000
```

---

## Stretch Goals

These are explicitly out of scope for the initial build but worth considering later:

- **Multi-calendar support** — let user pick which calendar to operate on.
- **Conflict detection** — "You already have something at 2pm. Want me to schedule around it?"
- **Reminders** — "Want me to send you a reminder 30 minutes before?"
- **Call transcription logging** — persist conversation logs for debugging.
- **Multiple STT/TTS providers** — experiment with ElevenLabs, Deepgram, etc. via ConversationRelay config.

---

## TODO (Production Hardening)

- [x] **WebSocket trust boundary**
  - Verify Twilio request signatures on HTTP webhooks.
  - Require a short-lived, one-time signed session token in `<ConversationRelay>` custom parameters and validate it on `setup` before processing prompts.
  - Reject/reap sessions that do not complete setup token validation quickly.

- [x] **Token security**
  - Encrypt Google access/refresh tokens at rest (AES-256-GCM using an app-managed key).
  - Store OAuth link tokens as hashes (SHA-256), not raw values.
  - Rotate/reissue link tokens on each onboarding/re-auth flow and expire after 15 minutes.

- [x] **Horizontal scalability**
  - Replace process-local conversation state with Redis-backed session storage (TTL-based), with optional local-memory fallback only for dev.
  - Ensure session cleanup is safe across multiple instances.

- [x] **OAuth robustness**
  - Use `access_type=offline`, `prompt=consent`, and `include_granted_scopes=true`.
  - Use narrowly-scoped permissions needed for event CRUD + timezone retrieval.
  - Treat refresh failures as re-auth required and trigger secure SMS re-link flow.

- [x] **Reliability SLOs and control loops**
  - Define and enforce latency budgets for voice turns (e.g., target p50/p95).
  - Add bounded retry/backoff for Anthropic and Google API calls.
  - Enforce max tool-loop iterations to prevent runaway loops.

- [x] **Idempotency and duplicate protection**
  - Deduplicate Twilio webhook deliveries by stable idempotency keys.
  - Deduplicate tool execution by `tool_use_id` within a call session and return cached tool results on retries.
