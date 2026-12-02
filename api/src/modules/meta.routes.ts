import { Router } from "express";
import { z } from "zod";
import { query } from "../db.js";
import { parse } from "../lib/http.js";
import { OPS_ROLES, requireRole } from "../middleware/auth.js";
import { geocode } from "../services/geo.js";

export const metaRouter = Router();

metaRouter.get("/warehouses", async (_req, res) => {
  res.json({ data: await query("SELECT * FROM warehouses ORDER BY code") });
});

/** MOCK geocoder — see services/geo.ts. Response marks provider as mock. */
metaRouter.get("/geocode", async (req, res) => {
  const { q } = parse(z.object({ q: z.string().max(100).default("") }), req.query);
  res.json({ data: geocode(q), meta: { provider: "mock-gazetteer" } });
});

metaRouter.get("/customers", requireRole(...OPS_ROLES), async (_req, res) => {
  res.json({ data: await query("SELECT id, name, email FROM users WHERE role = 'customer' ORDER BY name") });
});

metaRouter.get("/activity", requireRole(...OPS_ROLES), async (_req, res) => {
  res.json({ data: await query(`SELECT a.*, u.name AS actor_name FROM activity_log a LEFT JOIN users u ON u.id = a.actor_id ORDER BY a.created_at DESC LIMIT 50`) });
});
