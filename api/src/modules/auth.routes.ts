import { Router } from "express";
import bcrypt from "bcryptjs";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { config } from "../config.js";
import { one, query } from "../db.js";
import { AppError, parse } from "../lib/http.js";
import { authenticate, currentUser, signAccessToken, type AuthUser } from "../middleware/auth.js";

export const authRouter = Router();
const hash = (t: string) => createHash("sha256").update(t).digest("hex");

async function loadAuthUser(id: number): Promise<AuthUser | undefined> {
  return one<AuthUser>(
    `SELECT u.id, u.role, u.name, u.email, d.id AS "driverId"
       FROM users u LEFT JOIN drivers d ON d.user_id = u.id WHERE u.id = $1`, [id]);
}

async function issueTokens(user: AuthUser) {
  const refreshToken = randomBytes(32).toString("hex");
  await query("INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1,$2, now() + ($3 || ' days')::interval)",
    [user.id, hash(refreshToken), String(config.refreshTtlDays)]);
  return { accessToken: signAccessToken(user), refreshToken, user };
}

authRouter.post("/login", async (req, res) => {
  const body = parse(z.object({ email: z.string().email(), password: z.string().min(1) }), req.body);
  const row = await one<{ id: number; password_hash: string }>("SELECT id, password_hash FROM users WHERE email = $1", [body.email.toLowerCase()]);
  // Same error for unknown email and wrong password (no account enumeration).
  if (!row || !(await bcrypt.compare(body.password, row.password_hash))) {
    throw new AppError(401, "INVALID_CREDENTIALS", "Email or password is incorrect");
  }
  res.json({ data: await issueTokens((await loadAuthUser(row.id))!) });
});

/** Refresh-token rotation: the presented token is revoked and a new pair issued. */
authRouter.post("/refresh", async (req, res) => {
  const { refreshToken } = parse(z.object({ refreshToken: z.string().min(10) }), req.body);
  const row = await one<{ id: number; user_id: number }>(
    "UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now() RETURNING id, user_id",
    [hash(refreshToken)]);
  if (!row) throw new AppError(401, "INVALID_REFRESH", "Refresh token is invalid, expired or revoked");
  res.json({ data: await issueTokens((await loadAuthUser(row.user_id))!) });
});

authRouter.post("/logout", async (req, res) => {
  const { refreshToken } = parse(z.object({ refreshToken: z.string().optional() }), req.body ?? {});
  if (refreshToken) await query("UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1", [hash(refreshToken)]);
  res.json({ data: { ok: true } });
});

authRouter.get("/me", authenticate, (_req, res) => {
  res.json({ data: currentUser(res) });
});
