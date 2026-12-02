import { config } from "../config.js";
import { query, type Db, pool } from "../db.js";
import { log } from "../lib/logger.js";

/**
 * Notification service.
 *  - Every notification is persisted in-app first (source of truth, never lost).
 *  - Then delivered through a MOCK external provider (stands in for email/SMS) that fails at
 *    NOTIFY_FAILURE_RATE. Delivery retries with exponential backoff up to MAX_ATTEMPTS and the
 *    outcome (sent/failed + attempts) is recorded, so failed notifications are visible and retryable.
 */
const MAX_ATTEMPTS = 3;

export type NotifyInput = { userId?: number | null; type: string; title: string; message: string; shipmentId?: number | null };

export async function mockProviderSend(_n: NotifyInput, failureRate = config.notifyFailureRate) {
  if (Math.random() < failureRate) throw new Error("MOCK_PROVIDER_503");
  return { providerMessageId: `mock_${Date.now()}` };
}

export async function deliverWithRetry(id: number, n: NotifyInput, send = mockProviderSend, baseDelayMs = config.isTest ? 1 : 200) {
  let attempts = 0;
  while (attempts < MAX_ATTEMPTS) {
    attempts++;
    try {
      await send(n);
      await query("UPDATE notifications SET channel_status='sent', attempts=$2 WHERE id=$1", [id, attempts]);
      return { status: "sent" as const, attempts };
    } catch (e) {
      log("warn", "notification_delivery_failed", { notificationId: id, attempts, error: (e as Error).message });
      if (attempts < MAX_ATTEMPTS) await new Promise((r) => setTimeout(r, baseDelayMs * 2 ** (attempts - 1)));
    }
  }
  await query("UPDATE notifications SET channel_status='failed', attempts=$2 WHERE id=$1", [id, attempts]);
  return { status: "failed" as const, attempts };
}

/** Persist inside the caller's transaction; external delivery happens after commit (fire-and-forget). */
export async function notify(n: NotifyInput, db: Db = pool) {
  const [row] = await query<{ id: number }>(
    "INSERT INTO notifications (user_id, type, title, message, shipment_id) VALUES ($1,$2,$3,$4,$5) RETURNING id",
    [n.userId ?? null, n.type, n.title, n.message, n.shipmentId ?? null], db);
  if (!config.isTest) setTimeout(() => void deliverWithRetry(row.id, n).catch(() => {}), 50);
  return row.id;
}

export async function logActivity(actorId: number | null, action: string, entityType: string, entityId: number | null, details: object = {}, db: Db = pool) {
  await query("INSERT INTO activity_log (actor_id, action, entity_type, entity_id, details) VALUES ($1,$2,$3,$4,$5)",
    [actorId, action, entityType, entityId, JSON.stringify(details)], db);
}
