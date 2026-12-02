import type { Request, Response, NextFunction } from "express";
import { z, ZodError, type ZodType } from "zod";
import { log } from "./logger.js";

export class AppError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}
export const notFound = (what = "Resource") => new AppError(404, "NOT_FOUND", `${what} not found`);
export const forbidden = (msg = "You do not have permission to perform this action") => new AppError(403, "FORBIDDEN", msg);
export const conflict = (msg: string, details?: unknown) => new AppError(409, "CONFLICT", msg, details);

export function parse<T extends ZodType>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) {
    throw new AppError(422, "VALIDATION_ERROR", "Request validation failed",
      r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })));
  }
  return r.data;
}

export const idParam = z.coerce.number().int().positive();
export function paramId(req: Request, name = "id") {
  return parse(idParam, req.params[name]);
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  const requestId = res.locals.requestId;
  if (err instanceof AppError) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details }, requestId });
  }
  if (err instanceof ZodError) {
    return res.status(422).json({ error: { code: "VALIDATION_ERROR", message: "Invalid input", details: err.issues }, requestId });
  }
  if (err instanceof SyntaxError && "body" in (err as any)) {
    return res.status(400).json({ error: { code: "BAD_JSON", message: "Malformed JSON body" }, requestId });
  }
  const pgErr = err as { code?: string; constraint?: string };
  if (pgErr?.code === "23505") {
    return res.status(409).json({ error: { code: "CONFLICT", message: "Duplicate value", details: pgErr.constraint }, requestId });
  }
  if (pgErr?.code === "23514" || pgErr?.code === "23503") {
    return res.status(422).json({ error: { code: "CONSTRAINT_VIOLATION", message: "Data violates a database constraint", details: pgErr.constraint }, requestId });
  }
  log("error", "unhandled_error", { requestId, path: req.path, error: (err as Error)?.message, stack: (err as Error)?.stack });
  // Never leak stack traces to clients.
  return res.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Something went wrong" }, requestId });
}
