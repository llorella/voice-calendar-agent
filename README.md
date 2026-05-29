# Voice Calendar Agent

A phone-based Google Calendar assistant. Call a Twilio number, talk to an AI agent powered by Claude, and manage your calendar with your voice.

The voice layer uses [Twilio ConversationRelay](https://www.twilio.com/docs/voice/twiml/connect/conversationrelay) — Twilio handles speech-to-text and text-to-speech, so the server only deals with text over a WebSocket. Claude (Sonnet 4.5) runs an agentic tool loop to create, list, update, and delete Google Calendar events.

## How it works

1. User calls the Twilio number
2. Twilio sends a webhook to the server, which checks if the caller is registered
3. If registered, Twilio opens a WebSocket (ConversationRelay) to the server
4. User speaks → Twilio transcribes → server sends text to Claude with calendar tools → Claude responds → server sends text back → Twilio speaks it
5. The loop continues until the user hangs up or says goodbye

New users register by visiting a web page (`/register`), entering their phone number, and completing Google OAuth.

## Setup

### Prerequisites

- Node.js >= 20
- PostgreSQL
- A [Twilio](https://www.twilio.com) account with a phone number (voice-enabled)
- A [Google Cloud](https://console.cloud.google.com) project with the Calendar API enabled and OAuth 2.0 credentials
- An [Anthropic](https://console.anthropic.com) API key
- A tunnel for local dev ([ngrok](https://ngrok.com) or [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/))

### Install

```bash
npm install
```

### Database

```bash
createdb voiceagent
psql -d voiceagent -f db/schema.sql
```

### Environment

```bash
cp .env.example .env
# Fill in all values — see .env.example for descriptions
```

Generate an encryption key for token storage:

```bash
openssl rand -base64 32
```

### Configure external services

Point these to your public URL (ngrok/cloudflared domain):

- **Twilio** voice webhook → `POST https://<your-domain>/twilio/voice`
- **Twilio** status callback → `POST https://<your-domain>/twilio/status`
- **Google OAuth** redirect URI → `https://<your-domain>/auth/callback`

### Run

```bash
npm run dev
```

### Verify

```bash
npm run typecheck
npm test
```

## Demo

For an interview-ready walkthrough, see [DEMO.md](./DEMO.md). It includes the local checklist, a short call script, expected logs, and the operational talking points this project is meant to demonstrate.

## Stack

| Component | Technology |
|-----------|-----------|
| Server | Express + ws (WebSocket) |
| AI | Claude Sonnet 4.5 via @anthropic-ai/sdk |
| Voice | Twilio ConversationRelay (Deepgram STT, Google TTS) |
| Calendar | Google Calendar API via googleapis |
| Database | PostgreSQL (pg) |
| Sessions | In-memory (dev) or Redis (prod) |
| Language | TypeScript |

## Project structure

```
src/
├── index.ts              # Server bootstrap
├── config.ts             # Env validation (Zod)
├── routes/
│   ├── twilio.ts         # Voice + status webhooks
│   └── auth.ts           # Registration + OAuth flow
├── websocket/
│   └── conversation.ts   # ConversationRelay handler
├── services/
│   ├── llm.ts            # Claude agentic loop + tool execution
│   ├── calendar.ts       # Google Calendar CRUD
│   ├── oauth.ts          # Google OAuth
│   ├── crypto.ts         # AES-256-GCM encryption
│   └── ...               # twilio, retry, handoff, authLinks
├── tools/
│   └── definitions.ts    # Tool schemas (create/list/update/delete + end_call)
├── store/                # Session state (in-memory or Redis)
└── db/                   # Postgres queries
```

## Dry-run mode

Set `DRY_RUN=true` in `.env` to intercept write operations. Reads (`list_events`) still hit the real Google Calendar, but creates, updates, and deletes are logged to the console and return fake success responses. Useful for testing the full conversation flow without modifying real calendar data.
