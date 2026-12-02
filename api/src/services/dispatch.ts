import { one, query, tx } from "../db.js";
import { AppError, conflict, notFound } from "../lib/http.js";
import { log } from "../lib/logger.js";
import { changeStatus, lockShipment } from "./shipments.js";
import { logActivity, notify } from "./notifier.js";

/**
 * Assign (or reassign) a driver + vehicle to a shipment in ONE transaction.
 * Concurrency: the shipment row and vehicle row are locked FOR UPDATE, so two dispatchers assigning
 * at the same moment serialize; the partial unique index uq_active_assignment is the last line of
 * defence. Optional expectedVersion gives optimistic-lock semantics for stale UIs.
 */
export async function assignShipment(shipmentId: number, driverId: number, vehicleId: number, actorId: number, expectedVersion?: number) {
  return tx(async (client) => {
    let s = await lockShipment(client, shipmentId);
    if (expectedVersion !== undefined && s.version !== expectedVersion) {
      throw conflict("Shipment was modified by someone else. Refresh and try again.", { currentVersion: s.version });
    }
    if (!["created", "assigned", "delayed", "failed_delivery"].includes(s.status)) {
      throw new AppError(409, "INVALID_TRANSITION", `Cannot assign a shipment that is ${s.status}`);
    }
    const vehicle = await one<{ id: number; status: string; capacity_kg: number; plate: string }>(
      "SELECT id, status, capacity_kg, plate FROM vehicles WHERE id = $1 FOR UPDATE", [vehicleId], client);
    if (!vehicle) throw notFound("Vehicle");
    if (["maintenance", "inactive"].includes(vehicle.status)) throw conflict(`Vehicle ${vehicle.plate} is ${vehicle.status} and cannot be dispatched`);

    const driver = await one<{ id: number; status: string; user_id: number; name: string }>(
      "SELECT d.id, d.status, d.user_id, u.name FROM drivers d JOIN users u ON u.id = d.user_id WHERE d.id = $1 FOR UPDATE", [driverId], client);
    if (!driver) throw notFound("Driver");
    if (driver.status === "off_duty") throw conflict(`${driver.name} is off duty`);

    // Capacity check: current active load on the vehicle (excluding this shipment) + this shipment.
    const load = await one<{ kg: number }>(
      `SELECT COALESCE(SUM(s.weight_kg),0) AS kg FROM shipment_assignments a JOIN shipments s ON s.id = a.shipment_id
        WHERE a.vehicle_id = $1 AND a.active AND a.shipment_id <> $2`, [vehicleId, shipmentId], client);
    if (load!.kg + Number(s.weight_kg) > vehicle.capacity_kg) {
      throw new AppError(409, "CAPACITY_EXCEEDED", `Vehicle ${vehicle.plate} capacity exceeded (${load!.kg + Number(s.weight_kg)} / ${vehicle.capacity_kg} kg)`,
        { currentLoadKg: load!.kg, shipmentKg: s.weight_kg, capacityKg: vehicle.capacity_kg });
    }

    const prev = await one<{ vehicle_id: number; driver_id: number }>("SELECT vehicle_id, driver_id FROM shipment_assignments WHERE shipment_id = $1 AND active", [shipmentId], client);
    await query("UPDATE shipment_assignments SET active = false, released_at = now() WHERE shipment_id = $1 AND active", [shipmentId], client);
    if (prev) {
      await query(`UPDATE vehicles SET status='available' WHERE id=$1 AND status='in_use' AND NOT EXISTS (SELECT 1 FROM shipment_assignments WHERE vehicle_id=$1 AND active)`, [prev.vehicle_id], client);
      await query(`UPDATE drivers SET status='available' WHERE id=$1 AND status='on_duty' AND NOT EXISTS (SELECT 1 FROM shipment_assignments WHERE driver_id=$1 AND active)`, [prev.driver_id], client);
    }
    const assignment = await one(
      "INSERT INTO shipment_assignments (shipment_id, driver_id, vehicle_id, assigned_by) VALUES ($1,$2,$3,$4) RETURNING *",
      [shipmentId, driverId, vehicleId, actorId], client);
    await query("UPDATE vehicles SET status = 'in_use' WHERE id = $1", [vehicleId], client);
    await query("UPDATE drivers SET status = 'on_duty' WHERE id = $1", [driverId], client);

    if (s.status === "created") s = await changeStatus(client, s, "assigned", actorId, `Assigned to ${driver.name} / ${vehicle.plate}`);
    else {
      await query("UPDATE shipments SET version = version + 1, updated_at = now() WHERE id = $1", [shipmentId], client);
      await query("INSERT INTO shipment_status_history (shipment_id, from_status, to_status, changed_by, note) VALUES ($1,$2,$2,$3,$4)",
        [shipmentId, s.status, actorId, `Reassigned to ${driver.name} / ${vehicle.plate}`], client);
    }
    await notify({ userId: driver.user_id, type: "shipment_assigned", title: `New shipment ${s.tracking_code}`, message: `You have been assigned ${s.tracking_code} on vehicle ${vehicle.plate}.`, shipmentId }, client);
    await notify({ type: "shipment_assigned", title: `${s.tracking_code} assigned`, message: `${driver.name} • ${vehicle.plate}`, shipmentId }, client);
    await logActivity(actorId, "shipment.assigned", "shipment", shipmentId, { driverId, vehicleId }, client);
    return assignment;
  });
}

/**
 * Delayed-shipment detection. Idempotent: only shipments not already delayed are touched, rows are
 * claimed with FOR UPDATE SKIP LOCKED so overlapping runs never double-process.
 */
export async function detectDelays(actorId: number | null = null) {
  return tx(async (client) => {
    const rows = await query<{ id: number }>(
      `SELECT id FROM shipments
        WHERE status IN ('assigned','picked_up','in_transit','out_for_delivery')
          AND (promised_by < now() OR (eta IS NOT NULL AND eta > promised_by + interval '15 minutes'))
        FOR UPDATE SKIP LOCKED`, [], client);
    for (const r of rows) {
      const s = await lockShipment(client, r.id);
      const reason = new Date(s.promised_by) < new Date() ? "Promised delivery time has passed" : "Projected ETA is later than promised time";
      await changeStatus(client, s, "delayed", actorId, `Auto-detected: ${reason}`);
    }
    if (rows.length) log("info", "delay_detection", { delayed: rows.length });
    return { delayed: rows.map((r) => r.id) };
  });
}

export async function recordProofOfDelivery(shipmentId: number, actorId: number, p: { recipientName: string; notes?: string; deliveredAt?: Date; imageData?: string }) {
  return tx(async (client) => {
    const s = await lockShipment(client, shipmentId);
    if (!["out_for_delivery", "delayed"].includes(s.status)) {
      throw new AppError(409, "INVALID_TRANSITION", `Proof of delivery requires the shipment to be out for delivery (current: ${s.status})`);
    }
    const proof = await one(
      `INSERT INTO delivery_proofs (shipment_id, recipient_name, notes, delivered_at, image_data, captured_by)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, shipment_id, recipient_name, notes, delivered_at, created_at`,
      [shipmentId, p.recipientName, p.notes ?? null, p.deliveredAt ?? new Date(), p.imageData ?? null, actorId], client);
    await changeStatus(client, s, "delivered", actorId, `Delivered to ${p.recipientName}`);
    await query("UPDATE shipments SET current_lat = dest_lat, current_lng = dest_lng WHERE id = $1", [shipmentId], client);
    await query("UPDATE stops SET status = 'completed', completed_at = now() WHERE shipment_id = $1", [shipmentId], client);
    await notify({ userId: s.customer_id, type: "delivery_completed", title: `${s.tracking_code} delivered`, message: `Received by ${p.recipientName}.`, shipmentId }, client);
    await notify({ type: "delivery_completed", title: `Delivered: ${s.tracking_code}`, message: `Proof captured — received by ${p.recipientName}.`, shipmentId }, client);
    return proof;
  });
}
