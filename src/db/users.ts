import { query } from "./client";

export type UserRow = {
  id: string;
  phone_number: string;
  google_refresh_token_enc: string | null;
  google_access_token_enc: string | null;
  token_expires_at: Date | null;
  auth_token_hash: string | null;
  auth_token_expires_at: Date | null;
  google_timezone: string | null;
  created_at: Date;
  updated_at: Date;
};

function normalizeUser(row: Record<string, unknown>): UserRow {
  return {
    id: row.id as string,
    phone_number: row.phone_number as string,
    google_refresh_token_enc: (row.google_refresh_token_enc as string | null) ?? null,
    google_access_token_enc: (row.google_access_token_enc as string | null) ?? null,
    token_expires_at: (row.token_expires_at as Date | null) ?? null,
    auth_token_hash: (row.auth_token_hash as string | null) ?? null,
    auth_token_expires_at: (row.auth_token_expires_at as Date | null) ?? null,
    google_timezone: (row.google_timezone as string | null) ?? null,
    created_at: row.created_at as Date,
    updated_at: row.updated_at as Date,
  };
}

export async function findUserByPhone(phoneNumber: string): Promise<UserRow | null> {
  const result = await query<UserRow>(
    `
      select
        id,
        phone_number,
        google_refresh_token_enc,
        google_access_token_enc,
        token_expires_at,
        auth_token_hash,
        auth_token_expires_at,
        google_timezone,
        created_at,
        updated_at
      from users
      where phone_number = $1
      limit 1
    `,
    [phoneNumber]
  );

  if (!result.rowCount) {
    return null;
  }

  return normalizeUser(result.rows[0] as unknown as Record<string, unknown>);
}

export async function ensureUser(phoneNumber: string): Promise<UserRow> {
  const result = await query<UserRow>(
    `
      insert into users (phone_number)
      values ($1)
      on conflict (phone_number)
      do update set updated_at = now()
      returning
        id,
        phone_number,
        google_refresh_token_enc,
        google_access_token_enc,
        token_expires_at,
        auth_token_hash,
        auth_token_expires_at,
        google_timezone,
        created_at,
        updated_at
    `,
    [phoneNumber]
  );

  return normalizeUser(result.rows[0] as unknown as Record<string, unknown>);
}

export async function setOAuthLinkToken(
  phoneNumber: string,
  tokenHash: string,
  expiresAt: Date
): Promise<UserRow> {
  const result = await query<UserRow>(
    `
      insert into users (phone_number, auth_token_hash, auth_token_expires_at)
      values ($1, $2, $3)
      on conflict (phone_number)
      do update set
        auth_token_hash = excluded.auth_token_hash,
        auth_token_expires_at = excluded.auth_token_expires_at,
        updated_at = now()
      returning
        id,
        phone_number,
        google_refresh_token_enc,
        google_access_token_enc,
        token_expires_at,
        auth_token_hash,
        auth_token_expires_at,
        google_timezone,
        created_at,
        updated_at
    `,
    [phoneNumber, tokenHash, expiresAt]
  );

  return normalizeUser(result.rows[0] as unknown as Record<string, unknown>);
}

export async function findUserByOAuthTokenHash(tokenHash: string): Promise<UserRow | null> {
  const result = await query<UserRow>(
    `
      select
        id,
        phone_number,
        google_refresh_token_enc,
        google_access_token_enc,
        token_expires_at,
        auth_token_hash,
        auth_token_expires_at,
        google_timezone,
        created_at,
        updated_at
      from users
      where auth_token_hash = $1
        and auth_token_expires_at is not null
        and auth_token_expires_at > now()
      limit 1
    `,
    [tokenHash]
  );

  if (!result.rowCount) {
    return null;
  }

  return normalizeUser(result.rows[0] as unknown as Record<string, unknown>);
}

export async function clearOAuthToken(userId: string): Promise<void> {
  await query(
    `
      update users
      set
        auth_token_hash = null,
        auth_token_expires_at = null,
        updated_at = now()
      where id = $1
    `,
    [userId]
  );
}

export async function storeGoogleTokens(params: {
  userId: string;
  refreshTokenEnc?: string | null;
  accessTokenEnc?: string | null;
  accessTokenExpiresAt?: Date | null;
}): Promise<void> {
  await query(
    `
      update users
      set
        google_refresh_token_enc = coalesce($2, google_refresh_token_enc),
        google_access_token_enc = coalesce($3, google_access_token_enc),
        token_expires_at = coalesce($4, token_expires_at),
        updated_at = now()
      where id = $1
    `,
    [
      params.userId,
      params.refreshTokenEnc ?? null,
      params.accessTokenEnc ?? null,
      params.accessTokenExpiresAt ?? null,
    ]
  );
}

export async function updateAccessToken(
  userId: string,
  accessTokenEnc: string,
  expiresAt: Date
): Promise<void> {
  await query(
    `
      update users
      set
        google_access_token_enc = $2,
        token_expires_at = $3,
        updated_at = now()
      where id = $1
    `,
    [userId, accessTokenEnc, expiresAt]
  );
}

export async function updateUserTimezone(
  userId: string,
  timezone: string
): Promise<void> {
  await query(
    `
      update users
      set
        google_timezone = $2,
        updated_at = now()
      where id = $1
    `,
    [userId, timezone]
  );
}
