import type { AuthUser } from "../middleware/auth.js";
import { one, type Db, pool } from "../db.js";
import { forbidden, notFound } from "../lib/http.js";

/**
 * Resource-level authorization for shipments:
 *  - admin / dispatcher / warehouse: all shipments
 *  - driver: only shipments actively assigned to them
 *  - customer: only their own shipments
 * Returns a SQL predicate fragment (alias `s`) for list queries.
 */
export function shipmentScope(user: AuthUser, params: unknown[]): string {
  if (user.role === "driver") {
    params.push(user.driverId ?? -1);
    return `EXISTS (SELECT 1 FROM shipment_assignments a WHERE a.shipment_id = s.id AND a.active AND a.driver_id = $${params.length})`;
  }
  if (user.role === "customer") {
    params.push(user.id);
    return `s.customer_id = $${params.length}`;
  }
  return "TRUE";
}

export async function assertShipmentAccess(user: AuthUser, shipmentId: number, db: Db = pool) {
  const params: unknown[] = [shipmentId];
  const scope = shipmentScope(user, params);
  const row = await one<{ id: number; allowed: boolean }>(
    `SELECT s.id, (${scope}) AS allowed FROM shipments s WHERE s.id = $1`, params, db);
  if (!row) throw notFound("Shipment");
  // Customers/drivers get 404 instead of 403 so shipment existence is not leaked.
  if (!row.allowed) throw user.role === "customer" || user.role === "driver" ? notFound("Shipment") : forbidden();
}

/** Full GPS history is sensitive: customers only ever see the latest position. */
export const canSeeLocationHistory = (user: AuthUser) => user.role !== "customer";
