import { query } from "./client";

export async function createHandoffTokenRecord(params: {
  tokenHash: string;
  rawTokenEnc: string;
  callSid: string;
  phoneNumber: string;
  expiresAt: Date;
}): Promise<boolean> {
  const result = await query<{ id: number }>(
    `
      insert into handoff_tokens (
        token_hash,
        raw_token_enc,
        call_sid,
        phone_number,
        expires_at
      )
      values ($1, $2, $3, $4, $5)
      on conflict (call_sid) do nothing
      returning id
    `,
    [
      params.tokenHash,
      params.rawTokenEnc,
      params.callSid,
      params.phoneNumber,
      params.expiresAt,
    ]
  );

  return Boolean(result.rowCount);
}

export async function findActiveHandoffTokenByCallSid(
  callSid: string
): Promise<string | null> {
  const result = await query<{ raw_token_enc: string }>(
    `
      select raw_token_enc
      from handoff_tokens
      where call_sid = $1
        and raw_token_enc is not null
        and consumed_at is null
        and expires_at > now()
      limit 1
    `,
    [callSid]
  );

  if (!result.rowCount) {
    return null;
  }

  return result.rows[0].raw_token_enc;
}

export async function consumeHandoffToken(
  tokenHash: string
): Promise<string | null> {
  const result = await query<{ phone_number: string }>(
    `
      update handoff_tokens
      set consumed_at = now()
      where token_hash = $1
        and consumed_at is null
        and expires_at > now()
      returning phone_number
    `,
    [tokenHash]
  );

  if (!result.rowCount) {
    return null;
  }

  return result.rows[0].phone_number;
}

export async function pruneHandoffTokens(): Promise<number> {
  const result = await query(
    `
      delete from handoff_tokens
      where consumed_at is not null
         or expires_at < now()
    `
  );

  return result.rowCount ?? 0;
}
