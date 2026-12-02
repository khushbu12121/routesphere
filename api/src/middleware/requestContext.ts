import type { Request, Response, NextFunction } from "express";
import { randomUUID } from "node:crypto";
import { log } from "../lib/logger.js";

export function requestContext(req: Request, res: Response, next: NextFunction) {
  const incoming = req.header("x-request-id");
  const requestId = incoming && /^[\w-]{1,64}$/.test(incoming) ? incoming : randomUUID();
  res.locals.requestId = requestId;
  res.setHeader("x-request-id", requestId);
  const start = process.hrtime.bigint();
  res.on("finish", () => {
    metrics.requests++;
    if (res.statusCode >= 500) metrics.errors5xx++;
    log("info", "http_request", {
      requestId, method: req.method, path: req.originalUrl.split("?")[0], status: res.statusCode,
      ms: Number((process.hrtime.bigint() - start) / 1_000_000n), user: res.locals.user?.id,
    });
  });
  next();
}

export const metrics = { requests: 0, errors5xx: 0, gpsAccepted: 0, gpsDuplicates: 0, gpsOutOfOrder: 0, gpsRejected: 0, startedAt: new Date().toISOString() };
