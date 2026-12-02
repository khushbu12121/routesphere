import express from "express";
import cors from "cors";
import helmet from "helmet";
import { readFileSync } from "node:fs";
import YAML from "yaml";
import swaggerUi from "swagger-ui-express";
import { config } from "./config.js";
import { pool } from "./db.js";
import { errorHandler, AppError } from "./lib/http.js";
import { authenticate } from "./middleware/auth.js";
import { metrics, requestContext } from "./middleware/requestContext.js";
import { authRouter } from "./modules/auth.routes.js";
import { shipmentsRouter } from "./modules/shipments.routes.js";
import { fleetRouter } from "./modules/fleet.routes.js";
import { trackingRouter } from "./modules/tracking.routes.js";
import { routesRouter } from "./modules/routes.routes.js";
import { analyticsRouter } from "./modules/analytics.routes.js";
import { notificationsRouter } from "./modules/notifications.routes.js";
import { metaRouter } from "./modules/meta.routes.js";

export function createApp() {
  const app = express();
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(cors({ origin: config.corsOrigin.split(","), exposedHeaders: ["x-request-id"] }));
  app.use(express.json({ limit: "2mb" }));
  app.use(requestContext);

  // Liveness: process is up. Readiness: dependencies reachable.
  app.get("/health", (_req, res) => res.json({ status: "ok", service: "routesphere-api", uptimeSec: Math.round(process.uptime()) }));
  app.get("/ready", async (_req, res) => {
    const checks: Record<string, string> = {};
    try { await pool.query("SELECT 1"); checks.database = "ok"; } catch { checks.database = "down"; }
    try {
      const r = await fetch(`${config.optimizerUrl}/health`, { signal: AbortSignal.timeout(1500) });
      checks.optimizer = r.ok ? "ok" : "degraded";
    } catch { checks.optimizer = "down (ETA falls back to local estimate)"; }
    res.status(checks.database === "ok" ? 200 : 503).json({ status: checks.database === "ok" ? "ready" : "not_ready", checks });
  });
  app.get("/metrics", (_req, res) => res.json(metrics));

  const spec = YAML.parse(readFileSync(new URL("../openapi.yaml", import.meta.url), "utf8"));
  app.use("/api/docs", swaggerUi.serve, swaggerUi.setup(spec));
  app.get("/api/openapi.json", (_req, res) => res.json(spec));

  const v1 = express.Router();
  v1.use("/auth", authRouter);
  v1.use(authenticate);
  v1.use("/shipments", shipmentsRouter);
  v1.use("/fleet", fleetRouter);
  v1.use("/tracking", trackingRouter);
  v1.use("/routes", routesRouter);
  v1.use("/analytics", analyticsRouter);
  v1.use("/notifications", notificationsRouter);
  v1.use("/meta", metaRouter);
  app.use("/api/v1", v1);

  app.use((_req, _res, next) => next(new AppError(404, "NOT_FOUND", "Route not found")));
  app.use(errorHandler);
  return app;
}
