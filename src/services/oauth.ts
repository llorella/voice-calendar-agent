import { google } from "googleapis";
import { config } from "../config";
import { isRetriableHttpError, withRetry } from "./retry";

export type ExchangedTokens = {
  refreshToken: string | null;
  accessToken: string | null;
  expiryDate: Date | null;
};

export function createOAuthClient() {
  return new google.auth.OAuth2(
    config.GOOGLE_CLIENT_ID,
    config.GOOGLE_CLIENT_SECRET,
    config.GOOGLE_REDIRECT_URI
  );
}

export function buildGoogleAuthUrl(stateToken: string): string {
  const client = createOAuthClient();

  return client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: true,
    scope: [...config.OAUTH_SCOPES],
    state: stateToken,
  });
}

export async function exchangeCodeForTokens(code: string): Promise<ExchangedTokens> {
  const client = createOAuthClient();

  const tokenResponse = await withRetry(
    async () => client.getToken(code),
    {
      attempts: 3,
      baseDelayMs: 200,
      maxDelayMs: 1200,
      shouldRetry: isRetriableHttpError,
    }
  );

  const tokens = tokenResponse.tokens;

  return {
    refreshToken: tokens.refresh_token ?? null,
    accessToken: tokens.access_token ?? null,
    expiryDate: tokens.expiry_date ? new Date(tokens.expiry_date) : null,
  };
}
