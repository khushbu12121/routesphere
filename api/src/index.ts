import { createApp } from "./app.js";
import { config } from "./config.js";
import { pool } from "./db.js";
import { log } from "./lib/logger.js";
import { detectDelays } from "./services/dispatch.js";

const app = createApp();
const server = app.listen(config.port, () => log("info", "api_started", { port: config.port }));

// Background job: delayed-shipment detection. Idempotent and safe to overlap (SKIP LOCKED).
const timer = config.delayJobIntervalMs > 0
  ? setInterval(() => detectDelays().catch((e) => log("error", "delay_job_failed", { error: e.message })), config.delayJobIntervalMs)
  : null;

function shutdown(signal: string) {
  log("info", "shutdown", { signal });
  if (timer) clearInterval(timer);
  server.close(async () => { await pool.end(); process.exit(0); });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
