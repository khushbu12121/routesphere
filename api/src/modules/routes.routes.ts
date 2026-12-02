import { Router } from "express";
import { z } from "zod";
import { one, query, tx } from "../db.js";
import { AppError, notFound, parse } from "../lib/http.js";
import { currentUser, OPS_ROLES, requireRole, STAFF_ROLES } from "../middleware/auth.js";
import { callOptimizer } from "../services/optimizerClient.js";
import { SPEED_BY_TYPE } from "../services/eta.js";
import { logActivity } from "../services/notifier.js";

export const routesRouter = Router();

interface OptimizeResponse {
  algorithm: string;
  sequence: { stop_id: string; order: number; arrival: string; leg_distance_km: number; late_by_min: number; load_after_kg: number }[];
  unassigned: { stop_id: string; reason: string }[];
  total_distance_km: number; total_duration_min: number; total_load_kg: number; warnings: string[];
}

/**
 * Plan the delivery sequence for every active shipment on a vehicle. The Python service does the
 * math (stateless); Express owns persistence: old plans are superseded and stops re-sequenced in one transaction.
 */
routesRouter.post("/optimize", requireRole(...OPS_ROLES), async (req, res) => {
  const user = currentUser(res);
  const { vehicleId } = parse(z.object({ vehicleId: z.number().int().positive() }), req.body);
  const vehicle = await one<{ id: number; type: string; capacity_kg: number; plate: string; hlat: number; hlng: number }>(
    `SELECT v.*, w.lat AS hlat, w.lng AS hlng FROM vehicles v LEFT JOIN warehouses w ON w.id = v.home_warehouse_id WHERE v.id = $1`, [vehicleId]);
  if (!vehicle) throw notFound("Vehicle");

  const stops = await query<{ stop_id: number; shipment_id: number; lat: number; lng: number; weight_kg: number; window_start: string | null; window_end: string | null; current_lat: number | null; current_lng: number | null; last_location_at: string | null; driver_id: number }>(`
    SELECT st.id AS stop_id, s.id AS shipment_id, st.lat, st.lng, s.weight_kg, st.window_start, st.window_end,
           s.current_lat, s.current_lng, s.last_location_at, a.driver_id
      FROM shipment_assignments a JOIN shipments s ON s.id = a.shipment_id
      JOIN stops st ON st.shipment_id = s.id AND st.type = 'delivery' AND st.status = 'pending'
     WHERE a.vehicle_id = $1 AND a.active`, [vehicleId]);
  if (stops.length === 0) throw new AppError(422, "NO_STOPS", `Vehicle ${vehicle.plate} has no pending delivery stops to optimize`);

  // Start from the vehicle's most recent known GPS position, else its home warehouse.
  const latest = stops.filter((s) => s.current_lat != null).sort((a, b) => +new Date(b.last_location_at!) - +new Date(a.last_location_at!))[0];
  const start = latest ? { lat: latest.current_lat!, lng: latest.current_lng! } : { lat: vehicle.hlat ?? 28.6, lng: vehicle.hlng ?? 77.2 };

  const result = await callOptimizer<OptimizeResponse>("/optimize", {
    start, start_time: new Date().toISOString(),
    vehicle: { capacity_kg: vehicle.capacity_kg, avg_speed_kmh: SPEED_BY_TYPE[vehicle.type] ?? 28 },
    stops: stops.map((s) => ({ id: String(s.stop_id), lat: s.lat, lng: s.lng, demand_kg: s.weight_kg, window_start: s.window_start, window_end: s.window_end, service_min: 5 })),
  });

  const plan = await tx(async (client) => {
    await query("UPDATE route_plans SET status = 'superseded' WHERE vehicle_id = $1 AND status = 'active'", [vehicleId], client);
    const p = await one<{ id: number }>(
      `INSERT INTO route_plans (vehicle_id, driver_id, created_by, algorithm, total_distance_km, total_duration_min, total_load_kg, warnings)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [vehicleId, stops[0].driver_id, user.id, result.algorithm, result.total_distance_km, result.total_duration_min, result.total_load_kg,
        JSON.stringify([...result.warnings, ...result.unassigned.map((u) => `Stop ${u.stop_id}: ${u.reason}`)])], client);
    for (const step of result.sequence) {
      const st = await one<{ shipment_id: number }>("UPDATE stops SET route_plan_id = $2, sequence = $3, planned_eta = $4 WHERE id = $1 RETURNING shipment_id",
        [Number(step.stop_id), p!.id, step.order, step.arrival], client);
      await query("UPDATE shipments SET eta = $2 WHERE id = $1", [st!.shipment_id, step.arrival], client);
    }
    for (const u of result.unassigned) await query("UPDATE stops SET route_plan_id = NULL, sequence = NULL WHERE id = $1", [Number(u.stop_id)], client);
    await logActivity(user.id, "route.optimized", "vehicle", vehicleId, { planId: p!.id, stops: result.sequence.length }, client);
    return p!;
  });
  res.status(201).json({ data: { plan, ...result } });
});

routesRouter.get("/", requireRole(...STAFF_ROLES), async (req, res) => {
  const f = parse(z.object({ vehicleId: z.coerce.number().int().positive().optional() }), req.query);
  const params: unknown[] = [];
  let where = "rp.status = 'active'";
  if (f.vehicleId) { params.push(f.vehicleId); where += ` AND rp.vehicle_id = $1`; }
  const plans = await query(`
    SELECT rp.*, v.plate, u.name AS driver_name,
           COALESCE(json_agg(json_build_object('stop_id', st.id, 'sequence', st.sequence, 'address', st.address, 'lat', st.lat, 'lng', st.lng,
                    'planned_eta', st.planned_eta, 'status', st.status, 'shipment_id', s.id, 'tracking_code', s.tracking_code, 'shipment_status', s.status)
                    ORDER BY st.sequence) FILTER (WHERE st.id IS NOT NULL), '[]') AS stops
      FROM route_plans rp JOIN vehicles v ON v.id = rp.vehicle_id
      LEFT JOIN drivers d ON d.id = rp.driver_id LEFT JOIN users u ON u.id = d.user_id
      LEFT JOIN stops st ON st.route_plan_id = rp.id
      LEFT JOIN shipments s ON s.id = st.shipment_id
     WHERE ${where} GROUP BY rp.id, v.plate, u.name ORDER BY rp.created_at DESC`, params);
  res.json({ data: plans });
});
