import { Router } from "express";
import { one, query } from "../db.js";
import { notFound, paramId } from "../lib/http.js";
import { currentUser, OPS_ROLES, requireRole, STAFF_ROLES } from "../middleware/auth.js";
import { deliverWithRetry } from "../services/notifier.js";

export const notificationsRouter = Router();

/** Users see their own notifications; staff also see operations broadcasts (user_id IS NULL). */
const scope = (role: string) => (STAFF_ROLES.includes(role as any) ? "(user_id = $1 OR user_id IS NULL)" : "user_id = $1");

notificationsRouter.get("/", async (_req, res) => {
  const u = currentUser(res);
  const rows = await query(`SELECT * FROM notifications WHERE ${scope(u.role)} ORDER BY created_at DESC LIMIT 40`, [u.id]);
  const unread = await one<{ n: number }>(`SELECT COUNT(*)::int AS n FROM notifications WHERE ${scope(u.role)} AND read_at IS NULL`, [u.id]);
  res.json({ data: rows, meta: { unread: unread!.n } });
});

notificationsRouter.post("/read-all", async (_req, res) => {
  const u = currentUser(res);
  await query(`UPDATE notifications SET read_at = now() WHERE ${scope(u.role)} AND read_at IS NULL`, [u.id]);
  res.json({ data: { ok: true } });
});

notificationsRouter.post("/:id/read", async (req, res) => {
  const u = currentUser(res);
  const row = await one(`UPDATE notifications SET read_at = now() WHERE id = $2 AND ${scope(u.role)} RETURNING id`, [u.id, paramId(req)]);
  if (!row) throw notFound("Notification");
  res.json({ data: row });
});

/** Controlled recovery path for notifications whose external delivery failed. */
notificationsRouter.post("/:id/retry", requireRole(...OPS_ROLES), async (req, res) => {
  const n = await one<any>("SELECT * FROM notifications WHERE id = $1 AND channel_status = 'failed'", [paramId(req)]);
  if (!n) throw notFound("Failed notification");
  res.json({ data: await deliverWithRetry(n.id, { type: n.type, title: n.title, message: n.message }) });
});
