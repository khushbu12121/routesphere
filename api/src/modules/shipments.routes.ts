import { Router } from "express";
import { z } from "zod";
import { one, query, tx } from "../db.js";
import { AppError, forbidden, paramId, parse } from "../lib/http.js";
import { currentUser, OPS_ROLES, requireRole } from "../middleware/auth.js";
import { assertShipmentAccess, canSeeLocationHistory, shipmentScope } from "../services/access.js";
import { assignShipment, recordProofOfDelivery } from "../services/dispatch.js";
import { logActivity, notify } from "../services/notifier.js";
import { changeStatus, lockShipment, trackingCode } from "../services/shipments.js";
import { roleMaySet, STATUSES, TRANSITIONS } from "../services/statusMachine.js";
import { refreshEta } from "../services/tracking.js";

export const shipmentsRouter = Router();

const SHIPMENT_SELECT = `
  SELECT s.*, w.name AS origin_name, w.code AS origin_code, w.lat AS origin_lat, w.lng AS origin_lng,
         c.name AS customer_name, a.driver_id, a.vehicle_id, du.name AS driver_name, v.plate AS vehicle_plate, v.type AS vehicle_type
    FROM shipments s
    JOIN warehouses w ON w.id = s.origin_warehouse_id
    JOIN users c ON c.id = s.customer_id
    LEFT JOIN shipment_assignments a ON a.shipment_id = s.id AND a.active
    LEFT JOIN drivers d ON d.id = a.driver_id
    LEFT JOIN users du ON du.id = d.user_id
    LEFT JOIN vehicles v ON v.id = a.vehicle_id`;

const listQuery = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(STATUSES).optional(),
  priority: z.enum(["standard", "express", "critical"]).optional(),
  warehouseId: z.coerce.number().int().positive().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

shipmentsRouter.get("/", async (req, res) => {
  const user = currentUser(res);
  const f = parse(listQuery, req.query);
  const params: unknown[] = [];
  const where = [shipmentScope(user, params)];
  if (f.status) { params.push(f.status); where.push(`s.status = $${params.length}`); }
  if (f.priority) { params.push(f.priority); where.push(`s.priority = $${params.length}`); }
  if (f.warehouseId) { params.push(f.warehouseId); where.push(`s.origin_warehouse_id = $${params.length}`); }
  if (f.q) {
    params.push(`%${f.q}%`);
    where.push(`(s.tracking_code ILIKE $${params.length} OR s.recipient_name ILIKE $${params.length} OR s.dest_address ILIKE $${params.length} OR c.name ILIKE $${params.length})`);
  }
  const whereSql = where.join(" AND ");
  const [{ total }] = await query<{ total: number }>(`SELECT COUNT(*)::int AS total FROM shipments s JOIN users c ON c.id = s.customer_id WHERE ${whereSql}`, params);
  params.push(f.pageSize, (f.page - 1) * f.pageSize);
  const rows = await query(`${SHIPMENT_SELECT} WHERE ${whereSql} ORDER BY s.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
  res.json({ data: rows, meta: { page: f.page, pageSize: f.pageSize, total, totalPages: Math.ceil(total / f.pageSize) } });
});

const createSchema = z.object({
  customerId: z.number().int().positive().optional(),
  originWarehouseId: z.number().int().positive(),
  destAddress: z.string().trim().min(3).max(200),
  destLat: z.number().min(-90).max(90),
  destLng: z.number().min(-180).max(180),
  recipientName: z.string().trim().min(2).max(100),
  recipientPhone: z.string().trim().regex(/^[+\d][\d\s-]{6,18}$/, "Invalid phone number").optional(),
  weightKg: z.number().positive().max(20000),
  priority: z.enum(["standard", "express", "critical"]).default("standard"),
  windowStart: z.coerce.date().optional(),
  promisedBy: z.coerce.date(),
}).refine((b) => b.promisedBy.getTime() > Date.now(), { message: "promisedBy must be in the future", path: ["promisedBy"] })
  .refine((b) => !b.windowStart || b.windowStart < b.promisedBy, { message: "windowStart must be before promisedBy", path: ["windowStart"] });

shipmentsRouter.post("/", requireRole("admin", "dispatcher", "customer"), async (req, res) => {
  const user = currentUser(res);
  const b = parse(createSchema, req.body);
  // Customers always book for themselves; staff must say which customer.
  const customerId = user.role === "customer" ? user.id : b.customerId;
  if (!customerId) throw new AppError(422, "VALIDATION_ERROR", "customerId is required", [{ path: "customerId", message: "Required" }]);
  const customer = await one("SELECT id FROM users WHERE id = $1 AND role = 'customer'", [customerId]);
  if (!customer) throw new AppError(422, "VALIDATION_ERROR", "customerId must reference a customer account");
  const wh = await one<{ id: number; name: string; lat: number; lng: number }>("SELECT * FROM warehouses WHERE id = $1", [b.originWarehouseId]);
  if (!wh) throw new AppError(422, "VALIDATION_ERROR", "Unknown origin warehouse");

  const shipment = await tx(async (client) => {
    const s = await one<{ id: number; tracking_code: string }>(
      `INSERT INTO shipments (tracking_code, customer_id, origin_warehouse_id, dest_address, dest_lat, dest_lng, recipient_name, recipient_phone, weight_kg, priority, window_start, promised_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [trackingCode(), customerId, wh.id, b.destAddress, b.destLat, b.destLng, b.recipientName, b.recipientPhone ?? null, b.weightKg, b.priority, b.windowStart ?? null, b.promisedBy], client);
    await query("INSERT INTO stops (shipment_id, type, address, lat, lng) VALUES ($1,'pickup',$2,$3,$4)", [s!.id, wh.name, wh.lat, wh.lng], client);
    await query("INSERT INTO stops (shipment_id, type, address, lat, lng, window_start, window_end) VALUES ($1,'delivery',$2,$3,$4,$5,$6)",
      [s!.id, b.destAddress, b.destLat, b.destLng, b.windowStart ?? null, b.promisedBy], client);
    await query("INSERT INTO shipment_status_history (shipment_id, from_status, to_status, changed_by, note) VALUES ($1,NULL,'created',$2,'Shipment created')", [s!.id, user.id], client);
    await logActivity(user.id, "shipment.created", "shipment", s!.id, { trackingCode: s!.tracking_code }, client);
    await notify({ type: "shipment_created", title: `New shipment ${s!.tracking_code}`, message: `${b.weightKg} kg → ${b.destAddress}`, shipmentId: s!.id }, client);
    return s!;
  });
  await refreshEta(shipment.id);
  res.status(201).json({ data: await one(`${SHIPMENT_SELECT} WHERE s.id = $1`, [shipment.id]) });
});

shipmentsRouter.get("/:id", async (req, res) => {
  const user = currentUser(res);
  const id = paramId(req);
  await assertShipmentAccess(user, id);
  const shipment = await one(`${SHIPMENT_SELECT} WHERE s.id = $1`, [id]);
  const [stops, history, proof, events] = await Promise.all([
    query("SELECT * FROM stops WHERE shipment_id = $1 ORDER BY type = 'delivery', id", [id]),
    query(`SELECT h.*, u.name AS changed_by_name FROM shipment_status_history h LEFT JOIN users u ON u.id = h.changed_by WHERE shipment_id = $1 ORDER BY h.created_at, h.id`, [id]),
    one("SELECT id, recipient_name, notes, delivered_at, image_data, created_at FROM delivery_proofs WHERE shipment_id = $1", [id]),
    canSeeLocationHistory(user)
      ? query("SELECT id, event_id, lat, lng, speed_kmh, recorded_at, received_at, out_of_order, anomaly, source FROM gps_events WHERE shipment_id = $1 ORDER BY recorded_at DESC LIMIT 100", [id])
      : Promise.resolve(null),
  ]);
  if (user.role === "customer" && shipment) {
    delete (shipment as any).driver_id; delete (shipment as any).vehicle_id;
  }
  res.json({ data: { ...shipment, stops, history, proof, events, allowedTransitions: TRANSITIONS[(shipment as any).status as keyof typeof TRANSITIONS].filter((t) => roleMaySet(user.role, t)) } });
});

shipmentsRouter.patch("/:id/status", requireRole("admin", "dispatcher", "warehouse", "driver"), async (req, res) => {
  const user = currentUser(res);
  const id = paramId(req);
  const b = parse(z.object({ status: z.enum(STATUSES), note: z.string().trim().max(300).optional() }), req.body);
  await assertShipmentAccess(user, id);
  if (b.status === "delivered") throw new AppError(422, "PROOF_REQUIRED", "Use POST /shipments/:id/proof to mark a shipment delivered");
  if (b.status === "assigned") throw new AppError(422, "USE_ASSIGN", "Use POST /shipments/:id/assign to assign a shipment");
  if (!roleMaySet(user.role, b.status)) throw forbidden(`Role ${user.role} cannot set status ${b.status}`);
  const updated = await tx(async (client) => changeStatus(client, await lockShipment(client, id), b.status, user.id, b.note));
  res.json({ data: updated });
});

shipmentsRouter.post("/:id/assign", requireRole(...OPS_ROLES), async (req, res) => {
  const user = currentUser(res);
  const id = paramId(req);
  const b = parse(z.object({ driverId: z.number().int().positive(), vehicleId: z.number().int().positive(), expectedVersion: z.number().int().optional() }), req.body);
  const assignment = await assignShipment(id, b.driverId, b.vehicleId, user.id, b.expectedVersion);
  await refreshEta(id);
  res.status(201).json({ data: assignment });
});

const proofSchema = z.object({
  recipientName: z.string().trim().min(2).max(100),
  notes: z.string().trim().max(500).optional(),
  deliveredAt: z.coerce.date().optional(),
  imageData: z.string().max(1_500_000, "Image must be under ~1 MB")
    .regex(/^data:image\/(png|jpe?g|webp|svg\+xml);base64,/, "imageData must be a base64 image data URL").optional(),
}).refine((p) => !p.deliveredAt || p.deliveredAt.getTime() <= Date.now() + 60_000, { message: "deliveredAt cannot be in the future", path: ["deliveredAt"] });

shipmentsRouter.post("/:id/proof", requireRole("admin", "dispatcher", "driver"), async (req, res) => {
  const user = currentUser(res);
  const id = paramId(req);
  const b = parse(proofSchema, req.body);
  await assertShipmentAccess(user, id);
  res.status(201).json({ data: await recordProofOfDelivery(id, user.id, b) });
});

shipmentsRouter.get("/:id/eta", async (req, res) => {
  const user = currentUser(res);
  const id = paramId(req);
  await assertShipmentAccess(user, id);
  res.json({ data: await refreshEta(id) });
});

shipmentsRouter.get("/:id/events", async (req, res) => {
  const user = currentUser(res);
  const id = paramId(req);
  await assertShipmentAccess(user, id);
  if (!canSeeLocationHistory(user)) throw forbidden("Location history is restricted to operations staff and the assigned driver");
  res.json({ data: await query("SELECT * FROM gps_events WHERE shipment_id = $1 ORDER BY recorded_at DESC LIMIT 500", [id]) });
});

/** MOCK shipping-label provider: returns label data a carrier API would produce. */
shipmentsRouter.get("/:id/label", requireRole("admin", "dispatcher", "warehouse"), async (req, res) => {
  const id = paramId(req);
  const s = await one<any>(`${SHIPMENT_SELECT} WHERE s.id = $1`, [id]);
  if (!s) throw new AppError(404, "NOT_FOUND", "Shipment not found");
  res.json({
    data: {
      provider: "mock-label-service", labelId: `LBL-${s.tracking_code}`, trackingCode: s.tracking_code,
      barcode: s.tracking_code.replace("-", ""), from: `${s.origin_name} (${s.origin_code})`, to: s.dest_address,
      recipient: s.recipient_name, weightKg: s.weight_kg, priority: s.priority, promisedBy: s.promised_by,
      sortCode: `${s.origin_code}-${String(Math.round(s.dest_lat * 100) % 97).padStart(2, "0")}`,
    },
  });
});
