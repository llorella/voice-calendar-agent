function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function buildOnboardingTwiml(registerUrl: string): string {
  const message =
    `Hi! Looks like this is your first time calling. To get started, open your browser and go to ${registerUrl} to connect your Google Calendar. Once you've done that, call me back and we'll get started.`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say>${escapeXml(message)}</Say>
  <Hangup />
</Response>`;
}

export function buildReauthTwiml(registerUrl: string): string {
  const message =
    `Your Google Calendar connection needs to be refreshed. Please open your browser and go to ${registerUrl} to reconnect. Then call me back.`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say>${escapeXml(message)}</Say>
  <Hangup />
</Response>`;
}

export function buildConversationRelayTwiml(params: {
  websocketUrl: string;
  sessionToken: string;
  welcomeGreeting: string;
}): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect>
    <ConversationRelay
      url="${escapeXml(params.websocketUrl)}"
      ttsProvider="google"
      voice="en-US-Journey-F"
      transcriptionProvider="deepgram"
      language="en-US"
      welcomeGreeting="${escapeXml(params.welcomeGreeting)}"
    >
      <Parameter name="sessionToken" value="${escapeXml(params.sessionToken)}" />
    </ConversationRelay>
  </Connect>
</Response>`;
}
