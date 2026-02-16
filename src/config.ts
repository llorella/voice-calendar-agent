import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3000),
  BASE_URL: z.string().url(),

  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().url().optional(),

  TWILIO_ACCOUNT_SID: z.string().min(1),
  TWILIO_AUTH_TOKEN: z.string().min(1),
  TWILIO_PHONE_NUMBER: z.string().min(1),

  ANTHROPIC_API_KEY: z.string().min(1),

  GOOGLE_CLIENT_ID: z.string().min(1),
  GOOGLE_CLIENT_SECRET: z.string().min(1),
  GOOGLE_REDIRECT_URI: z.string().url(),

  TOKEN_ENCRYPTION_KEY: z.string().min(1),

  DRY_RUN: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),

  MAX_TOOL_LOOP_ROUNDS: z.coerce.number().int().positive().default(5),
  MAX_TURN_TIMEOUT_MS: z.coerce.number().int().positive().default(12000),
  CONVERSATION_TTL_SECONDS: z.coerce.number().int().positive().default(3600),
  HANDOFF_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(120),
});

const parsed = EnvSchema.safeParse(process.env);

if (!parsed.success) {
  // Keep startup failure explicit and early for config mistakes.
  const formatted = parsed.error.issues
    .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
    .join("; ");
  throw new Error(`Invalid environment configuration: ${formatted}`);
}

export const config = {
  ...parsed.data,
  OAUTH_SCOPES: [
    "https://www.googleapis.com/auth/calendar.events",
    "https://www.googleapis.com/auth/calendar.settings.readonly",
  ],
  LATENCY_TARGETS_MS: {
    P50: 1200,
    P95: 3000,
  },
} as const;

export type AppConfig = typeof config;
