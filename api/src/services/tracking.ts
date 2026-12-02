import { z } from "zod";
import { one, pool, query, tx } from "../db.js";
import { AppError } from "../lib/http.js";
import { metrics } from "../middleware/requestContext.js";
import { haversineKm } from "./geo.js";
import { estimateEta } from "./eta.js";
import { changeStatus, lockShipment, type ShipmentRow } from "./shipments.js";
import { callOptimizer } from "./optimizerClient.js";
import { log } from "../lib/logger.js";

/** Max plausible ground speed between two consecutive fixes. Faster jumps are flagged as anomalies (GPS glitch). */
export const MAX_PLAUSIBLE_KMH = 160;
const TRACKABLE = ["assigned", "picked_up", "in_transit", "out_for_delivery", "delayed", "failed_delivery"];

export const gpsEventSchema = z.object({
  eventId: z.string().trim().min(1).max(80),
  shipmentId: z.number().int().positive(),
  lat: z.number().min(-90, "Latitude must be between -90 and 90").max(90, "Latitude must be between -90 and 90"),
  lng: z.number().min(-180, "Longitude must be between -180 and 180").max(180, "Longitude must be between -180 and 180"),
  speedKmh: z.number().min(0).max(250).optional(),
  heading: z.number().min(0).max(360).optional(),
  recordedAt: z.coerce.date(),
  source: z.enum(["simulator", "device", "api"]).default("api"),
}).refine((e) => !(e.lat === 0 && e.lng === 0), { message: "Null-island (0,0) coordinates are rejected", path: ["lat"] })
  .refine((e) => e.recordedAt.getTime() <= Date.now() + 2 * 60_000, { message: "recordedAt is in the future", path: ["recordedAt"] })
  .refine((e) => e.recordedAt.getTime() >= Date.now() - 7 * 86400_000, { message: "recordedAt is older than 7 days", path: ["recordedAt"] });

export type GpsEventInput = z.infer<typeof gpsEventSchema>;
export type IngestOutcome = "accepted" | "duplicate" | "out_of_order" | "anomaly";

/**
 * Ingest one GPS event. Guarantees:
 *  - Idempotent: (shipment_id, event_id) is unique; a re-delivered event is a no-op ("duplicate").
 *  - History is always preserved: late/out-of-order events are stored but flagged.
 *  - The shipment's latest position only moves forward in time (recorded_at), never backwards,
 *    and is not moved by physically impossible jumps.
 *  - The shipment row is locked (SELECT ... FOR UPDATE) so concurrent events serialize per shipment.
 */
export async function ingestEvent(e: GpsEventInput): Promise<{ outcome: IngestOutcome; eventId: string }> {
  const outcome = await tx(async (client) => {
    const s = await lockShipment(client, e.shipmentId);
    if (!TRACKABLE.includes(s.status)) {
      throw new AppError(409, "SHIPMENT_NOT_TRACKABLE", `Shipment in status ${s.status} does not accept GPS events`);
    }
    const assignment = await one<{ vehicle_id: number }>("SELECT vehicle_id FROM shipment_assignments WHERE shipment_id = $1 AND active", [s.id], client);

    let outOfOrder = false;
    let anomaly: string | null = null;
    if (s.last_location_at) {
      const last = new Date(s.last_location_at).getTime();
      const cur = e.recordedAt.getTime();
      if (cur <= last) outOfOrder = true;
      else if (s.current_lat != null && s.current_lng != null) {
        const km = haversineKm({ lat: s.current_lat, lng: s.current_lng }, e);
        const hours = (cur - last) / 3_600_000;
        if (km > 0.5 && km / hours > MAX_PLAUSIBLE_KMH) anomaly = `implausible_jump:${Math.round(km / hours)}kmh`;
      }
    }

    const inserted = await one<{ id: number }>(
      `INSERT INTO gps_events (event_id, shipment_id, vehicle_id, lat, lng, speed_kmh, heading, recorded_at, out_of_order, anomaly, source)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (shipment_id, event_id) DO NOTHING RETURNING id`,
      [e.eventId, s.id, assignment?.vehicle_id ?? null, e.lat, e.lng, e.speedKmh ?? null, e.heading ?? null, e.recordedAt, outOfOrder, anomaly, e.source], client);

    if (!inserted) return "duplicate" as const;
    if (outOfOrder) return "out_of_order" as const;
    if (anomaly) return "anomaly" as const;

    await query("UPDATE shipments SET current_lat = $2, current_lng = $3, last_location_at = $4, updated_at = now() WHERE id = $1",
      [s.id, e.lat, e.lng, e.recordedAt], client);
    // A GPS fix locates the vehicle, so every other parcel already loaded on it moves too
    // (still only forward in time). Their own event history is not duplicated.
    if (assignment) {
      await query(
        `UPDATE shipments SET current_lat = $2, current_lng = $3, last_location_at = $4
          WHERE id IN (SELECT shipment_id FROM shipment_assignments WHERE vehicle_id = $1 AND active AND shipment_id <> $5)
            AND status IN ('picked_up','in_transit','out_for_delivery','delayed')
            AND (last_location_at IS NULL OR last_location_at < $4)`,
        [assignment.vehicle_id, e.lat, e.lng, e.recordedAt, s.id], client);
    }
    return "accepted" as const;
  });

  if (outcome === "accepted") metrics.gpsAccepted++;
  else if (outcome === "duplicate") metrics.gpsDuplicates++;
  else if (outcome === "out_of_order") metrics.gpsOutOfOrder++;
  if (outcome !== "accepted") log("info", "gps_event_flagged", { shipmentId: e.shipmentId, eventId: e.eventId, outcome });
  return { outcome, eventId: e.eventId };
}

/** Recompute and store ETA from the latest trusted position. */
export async function refreshEta(shipmentId: number) {
  const s = await one<ShipmentRow & { vehicle_type: string | null; wlat: number; wlng: number }>(
    `SELECT s.*, v.type AS vehicle_type, w.lat AS wlat, w.lng AS wlng FROM shipments s
       JOIN warehouses w ON w.id = s.origin_warehouse_id
       LEFT JOIN shipment_assignments a ON a.shipment_id = s.id AND a.active
       LEFT JOIN vehicles v ON v.id = a.vehicle_id WHERE s.id = $1`, [shipmentId]);
  if (!s) return null;
  const from = s.current_lat != null ? { lat: s.current_lat, lng: s.current_lng! } : { lat: s.wlat, lng: s.wlng };
  const r = await estimateEta(from, { lat: s.dest_lat, lng: s.dest_lng }, s.vehicle_type ?? "van");
  await query("UPDATE shipments SET eta = $2 WHERE id = $1", [shipmentId, r.eta]);
  return r;
}

type SimPoint = { lat: number; lng: number; recorded_at: string; speed_kmh: number; heading: number };

/**
 * GPS SIMULATOR (clearly simulated data). Asks the Python service to generate the next N fixes
 * along the path from the current position toward the destination, then pushes them through the
 * exact same ingestion pipeline a real device would use. With injectFaults, it also re-sends one
 * duplicate and one stale (out-of-order) event to demonstrate the guarantees above.
 */
export async function simulateMovement(shipmentId: number, actorId: number, steps = 4, injectFaults = false) {
  // Auto-advance the lifecycle so the demo flows: assigned → picked_up → in_transit.
  await tx(async (client) => {
    let s = await lockShipment(client, shipmentId);
    if (!TRACKABLE.includes(s.status) || s.status === "failed_delivery") {
      throw new AppError(409, "SHIPMENT_NOT_TRACKABLE", `Cannot simulate movement for a ${s.status} shipment`);
    }
    if (s.status === "assigned") s = await changeStatus(client, s, "picked_up", actorId, "Picked up (simulation)");
    if (s.status === "picked_up") await changeStatus(client, s, "in_transit", actorId, "Departed hub (simulation)");
  });

  const s = await one<ShipmentRow & { wlat: number; wlng: number; vehicle_type: string | null }>(
    `SELECT s.*, w.lat AS wlat, w.lng AS wlng, v.type AS vehicle_type FROM shipments s JOIN warehouses w ON w.id = s.origin_warehouse_id
       LEFT JOIN shipment_assignments a ON a.shipment_id = s.id AND a.active LEFT JOIN vehicles v ON v.id = a.vehicle_id WHERE s.id = $1`, [shipmentId]);
  const from = s!.current_lat != null ? { lat: s!.current_lat, lng: s!.current_lng! } : { lat: s!.wlat, lng: s!.wlng };
  const to = { lat: s!.dest_lat, lng: s!.dest_lng };
  const start = new Date(Math.max(Date.now() - steps * 60_000, s!.last_location_at ? new Date(s!.last_location_at).getTime() + 1000 : 0));

  let points: SimPoint[];
  let source: "python-service" | "fallback" = "python-service";
  try {
    const r = await callOptimizer<{ points: SimPoint[] }>("/simulate", {
      start: from, destination: to, steps, interval_sec: 60, avg_speed_kmh: 28, start_time: start.toISOString(), seed: shipmentId * 1000 + Date.now() % 1000,
    }, { retries: 0 });
    points = r.points;
  } catch {
    source = "fallback";
    points = Array.from({ length: steps }, (_, i) => {
      const f = Math.min(1, (i + 1) / Math.max(steps, Math.ceil(haversineKm(from, to) / 0.45)));
      return { lat: from.lat + (to.lat - from.lat) * f, lng: from.lng + (to.lng - from.lng) * f, recorded_at: new Date(start.getTime() + (i + 1) * 60_000).toISOString(), speed_kmh: 27, heading: 0 };
    });
  }

  const batch = `sim-${Date.now()}`;
  const results: { outcome: IngestOutcome; eventId: string }[] = [];
  for (const [i, p] of points.entries()) {
    results.push(await ingestEvent({ eventId: `${batch}-${i}`, shipmentId, lat: p.lat, lng: p.lng, speedKmh: p.speed_kmh, heading: p.heading, recordedAt: new Date(p.recorded_at), source: "simulator" }));
  }
  if (injectFaults && points.length > 1) {
    // Same event id again → must be ignored.
    results.push(await ingestEvent({ eventId: `${batch}-0`, shipmentId, lat: points[0].lat, lng: points[0].lng, recordedAt: new Date(points[0].recorded_at), source: "simulator" }));
    // A late-arriving fix from 10 minutes ago with a NEW id → stored, flagged, latest position untouched.
    results.push(await ingestEvent({ eventId: `${batch}-late`, shipmentId, lat: from.lat + 0.01, lng: from.lng - 0.01, recordedAt: new Date(start.getTime() - 10 * 60_000), source: "simulator" }));
  }

  // Arrived near destination → out for delivery.
  const after = await one<ShipmentRow>("SELECT * FROM shipments WHERE id = $1", [shipmentId]);
  if (after?.current_lat != null && haversineKm({ lat: after.current_lat, lng: after.current_lng! }, to) < 2 && ["in_transit", "delayed"].includes(after.status)) {
    await tx(async (client) => changeStatus(client, await lockShipment(client, shipmentId), "out_for_delivery", actorId, "Within 2 km of destination (simulation)"));
  }
  const eta = await refreshEta(shipmentId);
  return { results, source, eta };
}

export async function latestPositions() {
  return query(`
    SELECT s.id, s.tracking_code, s.status, s.priority, s.current_lat, s.current_lng, s.last_location_at, s.eta, s.promised_by,
           s.dest_lat, s.dest_lng, s.dest_address, w.lat AS origin_lat, w.lng AS origin_lng, w.name AS origin_name,
           v.plate, v.id AS vehicle_id, u.name AS driver_name
      FROM shipments s JOIN warehouses w ON w.id = s.origin_warehouse_id
      LEFT JOIN shipment_assignments a ON a.shipment_id = s.id AND a.active
      LEFT JOIN vehicles v ON v.id = a.vehicle_id
      LEFT JOIN drivers d ON d.id = a.driver_id LEFT JOIN users u ON u.id = d.user_id
     WHERE (s.status IN ('assigned','picked_up','in_transit','out_for_delivery','delayed') OR (s.status = 'failed_delivery' AND a.id IS NOT NULL))
     ORDER BY s.status = 'delayed' DESC, s.promised_by ASC`, [], pool);
}
