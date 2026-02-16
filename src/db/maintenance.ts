import { pruneHandoffTokens } from "./handoffTokens";
import { pruneOldWebhookDeliveries } from "./webhooks";

const WEBHOOK_RETENTION_DAYS = 7;

export async function runDbMaintenance(): Promise<void> {
  const [removedHandoffTokens, removedWebhookDeliveries] = await Promise.all([
    pruneHandoffTokens(),
    pruneOldWebhookDeliveries(WEBHOOK_RETENTION_DAYS),
  ]);

  if (removedHandoffTokens > 0 || removedWebhookDeliveries > 0) {
    console.log(
      `[DB] maintenance pruned handoff_tokens=${removedHandoffTokens}, webhook_deliveries=${removedWebhookDeliveries}`
    );
  }
}
