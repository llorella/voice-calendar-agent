import { query } from "./client";

export async function recordWebhookDelivery(dedupeKey: string): Promise<boolean> {
  const result = await query<{ dedupe_key: string }>(
    `
      insert into webhook_deliveries (dedupe_key)
      values ($1)
      on conflict (dedupe_key) do nothing
      returning dedupe_key
    `,
    [dedupeKey]
  );

  return Boolean(result.rowCount);
}

export async function pruneOldWebhookDeliveries(
  retentionDays: number
): Promise<number> {
  const result = await query(
    `
      delete from webhook_deliveries
      where created_at < now() - ($1::int * interval '1 day')
    `,
    [retentionDays]
  );

  return result.rowCount ?? 0;
}
