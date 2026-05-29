# Demo Runbook

This project is a working voice agent for calendar operations. It is meant to show operational agent engineering: external webhooks, OAuth, secure token storage, tool execution, dry-run safety, retries, and observable call handling.

## What To Demonstrate

- A caller registers a phone number at `/register` and completes Google OAuth.
- Twilio ConversationRelay connects a live phone call to the WebSocket server.
- The agent turns speech transcripts into Claude tool calls for Google Calendar.
- `DRY_RUN=true` intercepts create, update, and delete operations while allowing reads.
- Logs show call setup, session handoff, transcripts, responses, latency, and dry-run tool payloads.
- Reauth and unregistered callers get clear recovery paths instead of silent failures.

## Local Checklist

1. Start Postgres and apply the schema:

   ```bash
   psql -d voiceagent -f db/schema.sql
   ```

2. Start the public tunnel and make sure `BASE_URL` and `GOOGLE_REDIRECT_URI` use that domain.

3. Keep demo mode on unless you intentionally want live writes:

   ```bash
   DRY_RUN=true
   ```

4. Start the server:

   ```bash
   npm run dev
   ```

5. Open the registration page:

   ```text
   https://your-public-domain.example/register
   ```

6. Call the Twilio number and run the script below.

## Three-Minute Script

Use a dedicated demo calendar or leave `DRY_RUN=true`.

1. "What is on my calendar tomorrow?"
2. "Schedule demo prep tomorrow at 2 PM for 30 minutes."
3. "Move that demo prep to 3 PM."
4. "Cancel demo prep."
5. "Thanks, goodbye."

Expected logs:

```text
[WS] setup message received
[WS] session established: callSid=...
[WS] prompt: "..."
[DRY_RUN] create_event called with: {...}
[DRY_RUN] update_event called with: {...}
[DRY_RUN] delete_event called with: {...}
[WS] response (...ms): "..." [END_CALL]
```

## Reviewer Talking Points

- Webhook edge: Twilio signature validation and idempotent webhook delivery records.
- Handoff edge: short-lived hashed handoff tokens bind the HTTP webhook to the WebSocket call.
- Security edge: Google tokens are encrypted with AES-256-GCM before persistence.
- Reliability edge: retries and turn timeouts wrap model and Google API calls.
- Safety edge: dry-run mode blocks calendar writes but preserves the full tool loop.
- Ops edge: logs expose the call lifecycle and tool calls without needing a dashboard.

## Known Constraints

- This is optimized for a live demo, not multi-tenant production.
- In-memory conversation storage is the local default; Redis is supported for deployed sessions.
- Tests cover local pure behavior and safety paths, not live provider integrations.
