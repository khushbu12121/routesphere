import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { config } from "../config.js";
import { AppError, forbidden } from "../lib/http.js";

export type Role = "admin" | "dispatcher" | "warehouse" | "driver" | "customer";
export interface AuthUser { id: number; role: Role; name: string; email: string; driverId: number | null }

export const OPS_ROLES: Role[] = ["admin", "dispatcher"];
export const STAFF_ROLES: Role[] = ["admin", "dispatcher", "warehouse"];

export function signAccessToken(u: AuthUser) {
  return jwt.sign(u, config.jwtSecret, { expiresIn: config.accessTtl as jwt.SignOptions["expiresIn"] });
}

export function authenticate(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) return next(new AppError(401, "UNAUTHENTICATED", "Missing bearer token"));
  try {
    const payload = jwt.verify(header.slice(7), config.jwtSecret) as AuthUser;
    res.locals.user = { id: payload.id, role: payload.role, name: payload.name, email: payload.email, driverId: payload.driverId ?? null };
    next();
  } catch {
    next(new AppError(401, "INVALID_TOKEN", "Token is invalid or expired"));
  }
}

/** Route-level RBAC. Resource-level checks (e.g. "driver owns this shipment") live in services/access.ts. */
export const requireRole = (...roles: Role[]) => (_req: Request, res: Response, next: NextFunction) => {
  const user = res.locals.user as AuthUser | undefined;
  if (!user || !roles.includes(user.role)) return next(forbidden());
  next();
};

export const currentUser = (res: Response) => res.locals.user as AuthUser;
