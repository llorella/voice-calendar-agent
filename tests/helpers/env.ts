export function setRequiredEnv(overrides: Record<string, string> = {}): void {
  Object.assign(process.env, {
    NODE_ENV: "test",
    PORT: "3000",
    BASE_URL: "https://voice-calendar.example.test",
    DATABASE_URL: "postgresql://user:pass@localhost:5432/voiceagent_test",
    TWILIO_ACCOUNT_SID: "AC00000000000000000000000000000000",
    TWILIO_AUTH_TOKEN: "test_twilio_auth_token",
    TWILIO_PHONE_NUMBER: "+15551234567",
    ANTHROPIC_API_KEY: "test_anthropic_api_key",
    GOOGLE_CLIENT_ID: "test-google-client-id.apps.googleusercontent.com",
    GOOGLE_CLIENT_SECRET: "test_google_client_secret",
    GOOGLE_REDIRECT_URI: "https://voice-calendar.example.test/auth/callback",
    TOKEN_ENCRYPTION_KEY: "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
    DRY_RUN: "true",
    MAX_TOOL_LOOP_ROUNDS: "5",
    MAX_TURN_TIMEOUT_MS: "12000",
    CONVERSATION_TTL_SECONDS: "3600",
    HANDOFF_TOKEN_TTL_SECONDS: "120",
    ...overrides,
  });
}
