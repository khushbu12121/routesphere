import { Router } from "express";
import { one, query } from "../db.js";
import { requireRole, STAFF_ROLES } from "../middleware/auth.js";
import { callOptimizer } from "../services/optimizerClient.js";

export const analyticsRouter = Router();
analyticsRouter.use(requireRole(...STAFF_ROLES));

const pct = (n: number, d: number) => (d === 0 ? 0 : Math.round((n / d) * 1000) / 10);

/** Dispatcher dashboard. Every figure is computed from the database. */
analyticsRouter.get("/dashboard", async (_req, res) => {
  const [counts, fleet, perf, activity, recent, alerts, queue] = await Promise.all([
    query<{ status: string; n: number }>("SELECT status, COUNT(*)::int AS n FROM shipments GROUP BY status"),
    query<{ status: string; n: number }>("SELECT status, COUNT(*)::int AS n FROM vehicles GROUP BY status"),
    one<{ delivered: number; on_time: number; failed: number }>(`
      SELECT COUNT(*) FILTER (WHERE status = 'delivered')::int AS delivered,
             COUNT(*) FILTER (WHERE status = 'delivered' AND delivered_at <= promised_by)::int AS on_time,
             COUNT(*) FILTER (WHERE status = 'failed_delivery')::int AS failed FROM shipments`),
    query(`
      SELECT to_char(d, 'Mon DD') AS day,
             (SELECT COUNT(*)::int FROM shipments WHERE created_at::date = d) AS created,
             (SELECT COUNT(*)::int FROM shipments WHERE delivered_at::date = d) AS delivered
        FROM generate_series(CURRENT_DATE - 13, CURRENT_DATE, interval '1 day') AS g(d)`),
    query(`SELECT s.id, s.tracking_code, s.status, s.priority, s.dest_address, s.promised_by, s.eta, c.name AS customer_name, u.name AS driver_name
             FROM shipments s JOIN users c ON c.id = s.customer_id
             LEFT JOIN shipment_assignments a ON a.shipment_id = s.id AND a.active
             LEFT JOIN drivers d ON d.id = a.driver_id LEFT JOIN users u ON u.id = d.user_id
            ORDER BY s.updated_at DESC LIMIT 8`),
    query(`
      (SELECT 'delayed' AS kind, s.id AS ref_id, s.tracking_code AS title, 'Running late — promised ' || to_char(s.promised_by AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH24:MI') AS detail, s.updated_at AS at
         FROM shipments s WHERE s.status = 'delayed' ORDER BY s.promised_by LIMIT 5)
      UNION ALL
      (SELECT 'failed' , s.id, s.tracking_code, 'Delivery attempt failed', s.updated_at FROM shipments s WHERE s.status = 'failed_delivery' LIMIT 3)
      UNION ALL
      (SELECT 'maintenance', v.id, v.plate, m.type || ' ' || CASE WHEN m.status = 'in_progress' THEN 'in progress' WHEN m.scheduled_date < CURRENT_DATE THEN 'overdue' ELSE 'due ' || to_char(m.scheduled_date, 'DD Mon') END, m.created_at
         FROM maintenance_records m JOIN vehicles v ON v.id = m.vehicle_id
        WHERE m.status <> 'completed' AND m.scheduled_date <= CURRENT_DATE + 7 ORDER BY m.scheduled_date LIMIT 4)
      UNION ALL
      (SELECT 'notification_failed', n.id, n.title, 'External notification delivery failed after ' || n.attempts || ' attempts', n.created_at
         FROM notifications n WHERE n.channel_status = 'failed' ORDER BY n.created_at DESC LIMIT 2)`),
    query(`SELECT w.id, w.code, w.name,
                  COUNT(s.id) FILTER (WHERE s.status = 'created')::int AS awaiting_assignment,
                  COUNT(s.id) FILTER (WHERE s.status = 'assigned')::int AS awaiting_pickup,
                  COALESCE(SUM(s.weight_kg) FILTER (WHERE s.status IN ('created','assigned')),0) AS pending_kg
             FROM warehouses w LEFT JOIN shipments s ON s.origin_warehouse_id = w.id GROUP BY w.id ORDER BY w.code`),
  ]);
  const by = Object.fromEntries(counts.map((c) => [c.status, c.n]));
  const fleetBy = Object.fromEntries(fleet.map((c) => [c.status, c.n]));
  const total = counts.reduce((a, c) => a + c.n, 0);
  const totalVehicles = fleet.reduce((a, c) => a + c.n, 0);
  res.json({
    data: {
      kpis: {
        totalShipments: total,
        activeDeliveries: (by.picked_up ?? 0) + (by.in_transit ?? 0) + (by.out_for_delivery ?? 0),
        awaitingDispatch: by.created ?? 0,
        delayed: by.delayed ?? 0,
        delivered: by.delivered ?? 0,
        availableVehicles: fleetBy.available ?? 0,
        totalVehicles,
        onTimeRate: pct(perf!.on_time, perf!.delivered),
        successRate: pct(perf!.delivered, perf!.delivered + perf!.failed),
      },
      statusBreakdown: counts,
      activity, recent, alerts, warehouseQueue: queue,
    },
  });
});

analyticsRouter.get("/performance", async (_req, res) => {
  const [daily, utilization, drivers, priority, avgTime, delayed, fleetStatus, statusBreakdown] = await Promise.all([
    query(`
      SELECT to_char(delivered_at::date, 'Mon DD') AS day, COUNT(*)::int AS delivered,
             COUNT(*) FILTER (WHERE delivered_at <= promised_by)::int AS on_time,
             ROUND(100.0 * COUNT(*) FILTER (WHERE delivered_at <= promised_by) / COUNT(*), 1)::float AS on_time_rate
        FROM shipments WHERE status = 'delivered' AND delivered_at >= CURRENT_DATE - 29
       GROUP BY delivered_at::date ORDER BY delivered_at::date`),
    query(`
      SELECT v.plate, v.type, v.capacity_kg, v.status, COALESCE(SUM(s.weight_kg),0) AS load_kg,
             ROUND(100.0 * COALESCE(SUM(s.weight_kg),0) / v.capacity_kg, 1)::float AS utilization_pct,
             (SELECT COUNT(*)::int FROM shipment_assignments a2 WHERE a2.vehicle_id = v.id) AS lifetime_trips
        FROM vehicles v LEFT JOIN shipment_assignments a ON a.vehicle_id = v.id AND a.active
        LEFT JOIN shipments s ON s.id = a.shipment_id
       GROUP BY v.id ORDER BY utilization_pct DESC`),
    query(`
      SELECT u.name, COUNT(*) FILTER (WHERE s.status = 'delivered')::int AS delivered,
             COUNT(*) FILTER (WHERE s.status = 'delivered' AND s.delivered_at <= s.promised_by)::int AS on_time,
             COUNT(*) FILTER (WHERE s.status = 'failed_delivery')::int AS failed
        FROM drivers d JOIN users u ON u.id = d.user_id
        JOIN shipment_assignments a ON a.driver_id = d.id JOIN shipments s ON s.id = a.shipment_id
       GROUP BY u.name ORDER BY delivered DESC`),
    query("SELECT priority, COUNT(*)::int AS n FROM shipments GROUP BY priority ORDER BY priority"),
    one<{ hours: number }>(`SELECT ROUND(AVG(EXTRACT(EPOCH FROM delivered_at - created_at) / 3600)::numeric, 1)::float AS hours FROM shipments WHERE status = 'delivered'`),
    query(`SELECT s.id, s.tracking_code, s.dest_address, s.promised_by, s.eta, s.status,
                  ROUND(EXTRACT(EPOCH FROM (GREATEST(COALESCE(s.eta, now()), now()) - s.promised_by)) / 60)::int AS late_by_min
             FROM shipments s WHERE s.status IN ('delayed','failed_delivery') ORDER BY s.promised_by LIMIT 10`),
    query("SELECT status, COUNT(*)::int AS n FROM vehicles GROUP BY status"),
    query("SELECT status, COUNT(*)::int AS n FROM shipments GROUP BY status ORDER BY n DESC"),
  ]);
  const inUse = fleetStatus.find((f: any) => f.status === "in_use")?.n ?? 0;
  const totalV = fleetStatus.reduce((a: number, f: any) => a + f.n, 0);
  const totalDelivered = daily.reduce((a: number, d: any) => a + d.delivered, 0);
  const totalOnTime = daily.reduce((a: number, d: any) => a + d.on_time, 0);
  res.json({
    data: {
      summary: { onTimeRate30d: pct(totalOnTime, totalDelivered), delivered30d: totalDelivered, avgDeliveryHours: avgTime?.hours ?? 0, fleetUtilization: pct(inUse, totalV) },
      daily, utilization, drivers, priority, delayed, fleetStatus, statusBreakdown,
    },
  });
});

/** Aggregated fleet movement per vehicle trip (vehicle · shipment) for the last 24h, computed by the Python tracking service from raw GPS history. */
analyticsRouter.get("/fleet-report", async (_req, res) => {
  const events = await query<any>(`
    SELECT g.event_id, v.plate || ' · ' || s.tracking_code AS vehicle_id, g.lat, g.lng, g.recorded_at, g.speed_kmh
      FROM gps_events g JOIN vehicles v ON v.id = g.vehicle_id JOIN shipments s ON s.id = g.shipment_id
     WHERE g.recorded_at > now() - interval '24 hours' AND g.anomaly IS NULL AND NOT g.out_of_order
     ORDER BY g.recorded_at LIMIT 10000`);
  if (events.length === 0) return res.json({ data: { vehicles: [], total_distance_km: 0, duplicates: 0, anomalies: [], source: "python-service" } });
  const report = await callOptimizer<object>("/tracking/fleet-report", { events: events.map((e) => ({ ...e, recorded_at: new Date(e.recorded_at).toISOString() })) });
  res.json({ data: { ...report, source: "python-service" } });
});
