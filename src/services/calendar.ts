import { calendar_v3, google } from "googleapis";
import {
  findUserByPhone,
  storeGoogleTokens,
  updateUserTimezone,
  type UserRow,
} from "../db/users";
import { createOAuthClient } from "./oauth";
import { decryptSecret, encryptSecret } from "./crypto";
import { isRetriableHttpError, withRetry } from "./retry";

export class ReauthRequiredError extends Error {
  constructor(message = "Google authorization is no longer valid") {
    super(message);
    this.name = "ReauthRequiredError";
  }
}

export type CreateEventInput = {
  title: string;
  start_time: string;
  end_time: string;
  description?: string;
};

export type UpdateEventInput = {
  event_id: string;
  title?: string;
  start_time?: string;
  end_time?: string;
  description?: string;
};

export type ListEventsInput = {
  start_date: string;
  end_date: string;
};

function isUnauthorizedError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }

  const code = Reflect.get(error, "code") ?? Reflect.get(error, "status");
  return code === 401;
}

function resolveTimezoneFromEvent(
  event: calendar_v3.Schema$Event,
  fallbackTimezone = "UTC"
): string {
  return (
    event.start?.timeZone ?? event.end?.timeZone ?? fallbackTimezone
  );
}

function isDateOnly(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function resolveEventTimeForPatch(params: {
  explicitTime?: string;
  existingTime?: calendar_v3.Schema$EventDateTime;
  fallbackTimezone: string;
  fieldName: "start" | "end";
}): calendar_v3.Schema$EventDateTime {
  const { explicitTime, existingTime, fallbackTimezone, fieldName } = params;

  if (explicitTime) {
    if (isDateOnly(explicitTime)) {
      return { date: explicitTime };
    }

    return {
      dateTime: explicitTime,
      timeZone: existingTime?.timeZone ?? fallbackTimezone,
    };
  }

  if (existingTime?.dateTime) {
    return {
      dateTime: existingTime.dateTime,
      timeZone: existingTime.timeZone ?? fallbackTimezone,
    };
  }

  if (existingTime?.date) {
    return {
      date: existingTime.date,
    };
  }

  throw new Error(`Event update requires resolvable ${fieldName} value`);
}

export class CalendarService {
  async getUserTimezone(phoneNumber: string): Promise<string> {
    return this.withCalendar(phoneNumber, async (calendar, user) => {
      if (user.google_timezone) {
        return user.google_timezone;
      }

      const response = await calendar.settings.get({
        setting: "timezone",
      });

      const timezone = response.data.value ?? "UTC";
      await updateUserTimezone(user.id, timezone);
      return timezone;
    });
  }

  async createEvent(phoneNumber: string, input: CreateEventInput) {
    return this.withCalendar(phoneNumber, async (calendar, user) => {
      const timezone = user.google_timezone ?? (await this.getUserTimezone(phoneNumber));

      const response = await calendar.events.insert({
        calendarId: "primary",
        requestBody: {
          summary: input.title,
          description: input.description,
          start: {
            dateTime: input.start_time,
            timeZone: timezone,
          },
          end: {
            dateTime: input.end_time,
            timeZone: timezone,
          },
        },
      });

      return {
        id: response.data.id,
        title: response.data.summary,
        start: response.data.start,
        end: response.data.end,
        html_link: response.data.htmlLink,
      };
    });
  }

  async listEvents(phoneNumber: string, input: ListEventsInput) {
    return this.withCalendar(phoneNumber, async (calendar) => {
      const response = await calendar.events.list({
        calendarId: "primary",
        timeMin: input.start_date,
        timeMax: input.end_date,
        singleEvents: true,
        orderBy: "startTime",
        maxResults: 25,
      });

      return (response.data.items ?? []).map((event) => ({
        id: event.id,
        title: event.summary,
        start: event.start,
        end: event.end,
        status: event.status,
      }));
    });
  }

  async updateEvent(phoneNumber: string, input: UpdateEventInput) {
    return this.withCalendar(phoneNumber, async (calendar) => {
      const existingEvent = await calendar.events.get({
        calendarId: "primary",
        eventId: input.event_id,
      });

      const existing = existingEvent.data;
      const timezone = resolveTimezoneFromEvent(existing);
      const startTime = resolveEventTimeForPatch({
        explicitTime: input.start_time,
        existingTime: existing.start ?? undefined,
        fallbackTimezone: timezone,
        fieldName: "start",
      });
      const endTime = resolveEventTimeForPatch({
        explicitTime: input.end_time,
        existingTime: existing.end ?? undefined,
        fallbackTimezone: timezone,
        fieldName: "end",
      });

      const response = await calendar.events.patch({
        calendarId: "primary",
        eventId: input.event_id,
        requestBody: {
          summary: input.title ?? existing.summary,
          description: input.description ?? existing.description,
          start: startTime,
          end: endTime,
        },
      });

      return {
        id: response.data.id,
        title: response.data.summary,
        start: response.data.start,
        end: response.data.end,
        html_link: response.data.htmlLink,
      };
    });
  }

  async deleteEvent(phoneNumber: string, eventId: string) {
    return this.withCalendar(phoneNumber, async (calendar) => {
      await calendar.events.delete({
        calendarId: "primary",
        eventId,
      });

      return {
        deleted: true,
        event_id: eventId,
      };
    });
  }

  private async withCalendar<T>(
    phoneNumber: string,
    operation: (calendar: calendar_v3.Calendar, user: UserRow) => Promise<T>
  ): Promise<T> {
    const context = await this.getAuthenticatedContext(phoneNumber, false);
    let calendar = google.calendar({
      version: "v3",
      auth: context.client,
    });

    try {
      return await withRetry(
        async () => operation(calendar, context.user),
        {
          attempts: 3,
          baseDelayMs: 200,
          maxDelayMs: 1200,
          shouldRetry: isRetriableHttpError,
        }
      );
    } catch (error) {
      if (!isUnauthorizedError(error)) {
        throw error;
      }

      const refreshed = await this.getAuthenticatedContext(phoneNumber, true);
      calendar = google.calendar({
        version: "v3",
        auth: refreshed.client,
      });
      return operation(calendar, refreshed.user);
    }
  }

  private async getAuthenticatedContext(phoneNumber: string, forceRefresh: boolean) {
    const user = await findUserByPhone(phoneNumber);

    if (!user || !user.google_refresh_token_enc) {
      throw new ReauthRequiredError();
    }

    const refreshToken = decryptSecret(user.google_refresh_token_enc);
    let accessToken: string | null = null;

    const stillValid =
      !forceRefresh &&
      Boolean(user.google_access_token_enc) &&
      Boolean(user.token_expires_at) &&
      (user.token_expires_at?.getTime() ?? 0) - Date.now() > 60_000;

    if (stillValid && user.google_access_token_enc) {
      accessToken = decryptSecret(user.google_access_token_enc);
    } else {
      const refreshed = await this.refreshAccessToken(refreshToken);
      accessToken = refreshed.accessToken;

      await storeGoogleTokens({
        userId: user.id,
        refreshTokenEnc: refreshed.refreshToken
          ? encryptSecret(refreshed.refreshToken)
          : undefined,
        accessTokenEnc: encryptSecret(refreshed.accessToken),
        accessTokenExpiresAt: refreshed.expiryDate,
      });
    }

    const client = createOAuthClient();
    client.setCredentials({
      access_token: accessToken,
      refresh_token: refreshToken,
    });

    return {
      user,
      client,
    };
  }

  private async refreshAccessToken(refreshToken: string) {
    const oauthClient = createOAuthClient();
    oauthClient.setCredentials({ refresh_token: refreshToken });

    try {
      const tokenResponse = await withRetry(
        async () => oauthClient.refreshAccessToken(),
        {
          attempts: 3,
          baseDelayMs: 200,
          maxDelayMs: 1200,
          shouldRetry: isRetriableHttpError,
        }
      );

      const accessToken = tokenResponse.credentials.access_token;
      if (!accessToken) {
        throw new Error("Google token refresh succeeded without access token");
      }

      const expiryDate = tokenResponse.credentials.expiry_date
        ? new Date(tokenResponse.credentials.expiry_date)
        : new Date(Date.now() + 55 * 60 * 1000);

      return {
        accessToken,
        refreshToken: tokenResponse.credentials.refresh_token ?? null,
        expiryDate,
      };
    } catch {
      throw new ReauthRequiredError();
    }
  }
}
