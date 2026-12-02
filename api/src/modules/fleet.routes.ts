import { Router } from "express";
import { z } from "zod";
import { one, query, tx } from "../db.js";
import { AppError, conflict, notFound, paramId, parse } from "../lib/http.js";
import { currentUser, requireRole, STAFF_ROLES } from "../middleware/auth.js";
import { logActivity, notify } from "../services/notifier.js";

export const fleetRouter = Router();

// ---------- Vehicles ----------
fleetRouter.get("/vehicles", requireRole(...STAFF_ROLES), async (_req, res) => {
  res.json({
    data: await query(`
      SELECT v.*, w.name AS home_warehouse,
             COALESCE(l.active_shipments,0)::int AS active_shipments, COALESCE(l.load_kg,0) AS load_kg,
             m.next_maintenance, l.driver_name
        FROM vehicles v
        LEFT JOIN warehouses w ON w.id = v.home_warehouse_id
        LEFT JOIN LATERAL (
          SELECT COUNT(*) AS active_shipments, SUM(s.weight_kg) AS load_kg, MIN(u.name) AS driver_name
            FROM shipment_assignments a JOIN shipments s ON s.id = a.shipment_id
            JOIN drivers d ON d.id = a.driver_id JOIN users u ON u.id = d.user_id
           WHERE a.vehicle_id = v.id AND a.active) l ON TRUE
        LEFT JOIN LATERAL (
          SELECT MIN(scheduled_date) AS next_maintenance FROM maintenance_records
           WHERE vehicle_id = v.id AND status <> 'completed') m ON TRUE
       ORDER BY v.plate`),
  });
});

const vehicleSchema = z.object({
  plate: z.string().trim().toUpperCase().regex(/^[A-Z]{2}\s?\d{1,2}\s?[A-Z]{0,3}\s?\d{3,4}$/, "Plate must look like DL 01 AB 1234"),
  model: z.string().trim().min(2).max(60),
  type: z.enum(["bike", "van", "truck"]),
  capacityKg: z.number().positive().max(40000),
  homeWarehouseId: z.number().int().positive().optional(),
});

fleetRouter.post("/vehicles", requireRole("admin"), async (req, res) => {
  const b = parse(vehicleSchema, req.body);
  const v = await one("INSERT INTO vehicles (plate, model, type, capacity_kg, home_warehouse_id) VALUES ($1,$2,$3,$4,$5) RETURNING *",
    [b.plate, b.model, b.type, b.capacityKg, b.homeWarehouseId ?? null]);
  await logActivity(currentUser(res).id, "vehicle.created", "vehicle", (v as any).id, { plate: b.plate });
  res.status(201).json({ data: v });
});

fleetRouter.patch("/vehicles/:id", requireRole("admin", "dispatcher"), async (req, res) => {
  const id = paramId(req);
  const b = parse(z.object({ status: z.enum(["available", "maintenance", "inactive"]) }), req.body);
  const updated = await tx(async (client) => {
    const v = await one<{ id: number }>("SELECT id FROM vehicles WHERE id = $1 FOR UPDATE", [id], client);
    if (!v) throw notFound("Vehicle");
    const active = await one<{ n: number }>("SELECT COUNT(*)::int AS n FROM shipment_assignments WHERE vehicle_id = $1 AND active", [id], client);
    if (active!.n > 0) throw conflict(`Vehicle has ${active!.n} active shipment(s); reassign them first`);
    return one("UPDATE vehicles SET status = $2 WHERE id = $1 RETURNING *", [id, b.status], client);
  });
  await logActivity(currentUser(res).id, "vehicle.status_changed", "vehicle", id, b);
  res.json({ data: updated });
});

// ---------- Drivers ----------
fleetRouter.get("/drivers", requireRole(...STAFF_ROLES), async (_req, res) => {
  res.json({
    data: await query(`
      SELECT d.*, u.name, u.email,
             (SELECT COUNT(*)::int FROM shipment_assignments a WHERE a.driver_id = d.id AND a.active) AS active_shipments,
             (SELECT COUNT(*)::int FROM shipment_assignments a JOIN shipments s ON s.id = a.shipment_id
               WHERE a.driver_id = d.id AND s.status = 'delivered') AS delivered_count,
             (SELECT v.plate FROM shipment_assignments a JOIN vehicles v ON v.id = a.vehicle_id
               WHERE a.driver_id = d.id AND a.active LIMIT 1) AS current_vehicle
        FROM drivers d JOIN users u ON u.id = d.user_id ORDER BY u.name`),
  });
});

fleetRouter.patch("/drivers/:id", requireRole("admin", "dispatcher"), async (req, res) => {
  const id = paramId(req);
  const b = parse(z.object({ status: z.enum(["available", "off_duty"]) }), req.body);
  const active = await one<{ n: number }>("SELECT COUNT(*)::int AS n FROM shipment_assignments WHERE driver_id = $1 AND active", [id]);
  if (b.status === "off_duty" && active!.n > 0) throw conflict("Driver has active shipments; reassign them before going off duty");
  const d = await one("UPDATE drivers SET status = $2 WHERE id = $1 RETURNING *", [id, b.status]);
  if (!d) throw notFound("Driver");
  res.json({ data: d });
});

/** Driver task view: the logged-in driver's active shipments, in planned route order. */
fleetRouter.get("/drivers/me/tasks", requireRole("driver"), async (_req, res) => {
  const user = currentUser(res);
  res.json({
    data: await query(`
      SELECT s.id, s.tracking_code, s.status, s.priority, s.dest_address, s.dest_lat, s.dest_lng, s.recipient_name, s.recipient_phone,
             s.weight_kg, s.promised_by, s.eta, s.current_lat, s.current_lng, s.last_location_at, s.version, w.lat AS origin_lat, w.lng AS origin_lng,
             v.plate, v.id AS vehicle_id, w.name AS origin_name, st.sequence, st.planned_eta
        FROM shipment_assignments a
        JOIN shipments s ON s.id = a.shipment_id
        JOIN vehicles v ON v.id = a.vehicle_id
        JOIN warehouses w ON w.id = s.origin_warehouse_id
        LEFT JOIN stops st ON st.shipment_id = s.id AND st.type = 'delivery'
       WHERE a.driver_id = $1 AND a.active
       ORDER BY st.sequence NULLS LAST, s.promised_by`, [user.driverId ?? -1]),
  });
});

// ---------- Maintenance ----------
fleetRouter.get("/maintenance", requireRole(...STAFF_ROLES), async (req, res) => {
  const f = parse(z.object({ vehicleId: z.coerce.number().int().positive().optional() }), req.query);
  const params: unknown[] = [];
  let where = "TRUE";
  if (f.vehicleId) { params.push(f.vehicleId); where = "m.vehicle_id = $1"; }
  res.json({
    data: await query(`SELECT m.*, v.plate, v.model FROM maintenance_records m JOIN vehicles v ON v.id = m.vehicle_id
                        WHERE ${where} ORDER BY (m.status = 'completed'), m.scheduled_date DESC`, params),
  });
});

const maintenanceSchema = z.object({
  vehicleId: z.number().int().positive(),
  type: z.enum(["service", "repair", "inspection", "tyres", "insurance"]),
  scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD"),
  cost: z.number().min(0).max(10_000_000).optional(),
  notes: z.string().trim().max(500).optional(),
});

fleetRouter.post("/maintenance", requireRole("admin", "dispatcher"), async (req, res) => {
  const user = currentUser(res);
  const b = parse(maintenanceSchema, req.body);
  const v = await one<{ plate: string }>("SELECT plate FROM vehicles WHERE id = $1", [b.vehicleId]);
  if (!v) throw new AppError(422, "VALIDATION_ERROR", "Unknown vehicle");
  const m = await one("INSERT INTO maintenance_records (vehicle_id, type, scheduled_date, cost, notes, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *",
    [b.vehicleId, b.type, b.scheduledDate, b.cost ?? null, b.notes ?? null, user.id]);
  await notify({ type: "maintenance_scheduled", title: `Maintenance scheduled: ${v.plate}`, message: `${b.type} on ${b.scheduledDate}` });
  await logActivity(user.id, "maintenance.created", "vehicle", b.vehicleId, b);
  res.status(201).json({ data: m });
});

/** Status flow scheduled → in_progress → completed keeps the vehicle's availability in sync. */
fleetRouter.patch("/maintenance/:id", requireRole("admin", "dispatcher"), async (req, res) => {
  const user = currentUser(res);
  const id = paramId(req);
  const b = parse(z.object({ status: z.enum(["in_progress", "completed"]), cost: z.number().min(0).optional(), notes: z.string().max(500).optional() }), req.body);
  const result = await tx(async (client) => {
    const m = await one<{ id: number; vehicle_id: number; status: string }>("SELECT * FROM maintenance_records WHERE id = $1 FOR UPDATE", [id], client);
    if (!m) throw notFound("Maintenance record");
    const allowed: Record<string, string[]> = { scheduled: ["in_progress", "completed"], in_progress: ["completed"], completed: [] };
    if (!allowed[m.status].includes(b.status)) throw new AppError(409, "INVALID_TRANSITION", `Cannot move maintenance from ${m.status} to ${b.status}`);
    if (b.status === "in_progress") {
      const active = await one<{ n: number }>("SELECT COUNT(*)::int AS n FROM shipment_assignments WHERE vehicle_id = $1 AND active", [m.vehicle_id], client);
      if (active!.n > 0) throw conflict("Vehicle is carrying active shipments; reassign them before starting maintenance");
      await query("UPDATE vehicles SET status = 'maintenance' WHERE id = $1", [m.vehicle_id], client);
    } else {
      await query("UPDATE vehicles SET status = 'available' WHERE id = $1 AND status = 'maintenance'", [m.vehicle_id], client);
    }
    return one(`UPDATE maintenance_records SET status = $2, cost = COALESCE($3, cost), notes = COALESCE($4, notes),
                  completed_date = CASE WHEN $2 = 'completed' THEN CURRENT_DATE ELSE completed_date END WHERE id = $1 RETURNING *`,
      [id, b.status, b.cost ?? null, b.notes ?? null], client);
  });
  await logActivity(user.id, "maintenance.updated", "maintenance", id, b);
  res.json({ data: result });
});
