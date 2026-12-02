import type { PoolClient } from "pg";
import { one, query } from "../db.js";
import { AppError, notFound } from "../lib/http.js";
import { canTransition, type ShipmentStatus } from "./statusMachine.js";
import { logActivity, notify } from "./notifier.js";

export interface ShipmentRow {
  id: number; tracking_code: string; status: ShipmentStatus; customer_id: number; weight_kg: number;
  dest_lat: number; dest_lng: number; dest_address: string; promised_by: string; eta: string | null;
  current_lat: number | null; current_lng: number | null; last_location_at: string | null; version: number;
  origin_warehouse_id: number;
}

export async function lockShipment(client: PoolClient, id: number) {
  const s = await one<ShipmentRow>("SELECT * FROM shipments WHERE id = $1 FOR UPDATE", [id], client);
  if (!s) throw notFound("Shipment");
  return s;
}

/**
 * The single place where shipment status changes. Enforces the state machine, writes the
 * status history (audit trail), bumps the optimistic-lock version and emits notifications.
 */
export async function changeStatus(client: PoolClient, s: ShipmentRow, to: ShipmentStatus, actorId: number | null, note?: string) {
  if (s.status === to) return s;
  if (!canTransition(s.status, to)) {
    throw new AppError(409, "INVALID_TRANSITION", `Cannot move shipment from ${s.status} to ${to}`, { from: s.status, to });
  }
  const updated = await one<ShipmentRow>(
    `UPDATE shipments SET status = $2, version = version + 1, updated_at = now(),
            delivered_at = CASE WHEN $2 = 'delivered' THEN now() ELSE delivered_at END
      WHERE id = $1 RETURNING *`, [s.id, to], client);
  await query("INSERT INTO shipment_status_history (shipment_id, from_status, to_status, changed_by, note) VALUES ($1,$2,$3,$4,$5)",
    [s.id, s.status, to, actorId, note ?? null], client);
  await logActivity(actorId, "shipment.status_changed", "shipment", s.id, { from: s.status, to, note }, client);

  if (to === "delayed") {
    await notify({ type: "shipment_delayed", title: `Shipment ${s.tracking_code} delayed`, message: note ?? "Shipment is running behind its promised delivery time.", shipmentId: s.id }, client);
    await notify({ userId: s.customer_id, type: "shipment_delayed", title: `Your shipment ${s.tracking_code} is delayed`, message: "We're sorry — your delivery is running late. Track it for the latest ETA.", shipmentId: s.id }, client);
  } else if (to === "out_for_delivery") {
    await notify({ userId: s.customer_id, type: "out_for_delivery", title: `${s.tracking_code} is out for delivery`, message: "Your shipment will arrive soon.", shipmentId: s.id }, client);
  } else if (to === "failed_delivery") {
    await notify({ type: "delivery_failed", title: `Delivery failed: ${s.tracking_code}`, message: note ?? "Delivery attempt failed. Re-attempt or cancel.", shipmentId: s.id }, client);
  }
  if (to === "delivered" || to === "cancelled") await releaseAssignment(client, s.id);
  return updated!;
}

/** Deactivate the active assignment and free the vehicle/driver if they have no other active work. */
export async function releaseAssignment(client: PoolClient, shipmentId: number) {
  const a = await one<{ driver_id: number; vehicle_id: number }>(
    "UPDATE shipment_assignments SET active = false, released_at = now() WHERE shipment_id = $1 AND active RETURNING driver_id, vehicle_id",
    [shipmentId], client);
  if (!a) return;
  await query(`UPDATE vehicles SET status = 'available' WHERE id = $1 AND status = 'in_use'
                 AND NOT EXISTS (SELECT 1 FROM shipment_assignments WHERE vehicle_id = $1 AND active)`, [a.vehicle_id], client);
  await query(`UPDATE drivers SET status = 'available' WHERE id = $1 AND status = 'on_duty'
                 AND NOT EXISTS (SELECT 1 FROM shipment_assignments WHERE driver_id = $1 AND active)`, [a.driver_id], client);
}

export function trackingCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let s = "RS-";
  for (let i = 0; i < 8; i++) s += alphabet[Math.floor(Math.random() * alphabet.length)];
  return s;
}
