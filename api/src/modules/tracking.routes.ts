import { Router } from "express";
import { z } from "zod";
import { AppError, parse } from "../lib/http.js";
import { currentUser, OPS_ROLES, requireRole, STAFF_ROLES } from "../middleware/auth.js";
import { assertShipmentAccess } from "../services/access.js";
import { detectDelays } from "../services/dispatch.js";
import { gpsEventSchema, ingestEvent, latestPositions, refreshEta, simulateMovement } from "../services/tracking.js";

export const trackingRouter = Router();

/**
 * GPS ingestion. Accepts one event or { events: [...] } (max 200). Each event is validated and
 * processed independently so one bad fix doesn't drop a whole batch.
 */
trackingRouter.post("/events", requireRole("admin", "dispatcher", "driver"), async (req, res) => {
  const user = currentUser(res);
  const raw: unknown[] = Array.isArray(req.body?.events) ? req.body.events : [req.body];
  if (raw.length === 0 || raw.length > 200) throw new AppError(422, "VALIDATION_ERROR", "Send between 1 and 200 events");
  const events = raw.map((e) => parse(gpsEventSchema, e));
  // Authorization first (a driver may only report location for their own active shipments).
  for (const id of new Set(events.map((e) => e.shipmentId))) await assertShipmentAccess(user, id);
  const results = [];
  for (const e of events) results.push(await ingestEvent(e));
  for (const id of new Set(events.map((e) => e.shipmentId))) await refreshEta(id);
  const summary = results.reduce<Record<string, number>>((acc, r) => ({ ...acc, [r.outcome]: (acc[r.outcome] ?? 0) + 1 }), {});
  res.status(202).json({ data: { results, summary } });
});

trackingRouter.post("/simulate", requireRole(...OPS_ROLES), async (req, res) => {
  const user = currentUser(res);
  const b = parse(z.object({ shipmentId: z.number().int().positive(), steps: z.number().int().min(1).max(20).default(4), injectFaults: z.boolean().default(false) }), req.body);
  const r = await simulateMovement(b.shipmentId, user.id, b.steps, b.injectFaults);
  const summary = r.results.reduce<Record<string, number>>((acc, x) => ({ ...acc, [x.outcome]: (acc[x.outcome] ?? 0) + 1 }), {});
  res.json({ data: { ...r, summary } });
});

trackingRouter.get("/live", requireRole(...STAFF_ROLES), async (_req, res) => {
  res.json({ data: await latestPositions() });
});

/** Customer/any-role tracking by shipment id (resource-scoped; customers get latest point only). */
trackingRouter.get("/shipments/:id/latest", async (req, res) => {
  const id = parse(z.coerce.number().int().positive(), req.params.id);
  await assertShipmentAccess(currentUser(res), id);
  const eta = await refreshEta(id);
  res.json({ data: eta });
});

trackingRouter.post("/detect-delays", requireRole(...OPS_ROLES), async (_req, res) => {
  res.json({ data: await detectDelays(currentUser(res).id) });
});
