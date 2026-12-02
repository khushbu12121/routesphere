import { readFileSync, existsSync } from "node:fs";

// Minimal .env loader (avoids an extra dependency). Real env vars take precedence.
const envPath = new URL("../.env", import.meta.url);
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}

const env = process.env;
export const config = {
  port: Number(env.PORT ?? 4000),
  databaseUrl: env.DATABASE_URL ?? "postgres://routesphere:routesphere@localhost:5432/routesphere",
  jwtSecret: env.JWT_SECRET ?? "dev-secret",
  jwtRefreshSecret: env.JWT_REFRESH_SECRET ?? "dev-refresh-secret",
  accessTtl: "2h",
  refreshTtlDays: 7,
  optimizerUrl: env.OPTIMIZER_URL ?? "http://localhost:8000",
  optimizerTimeoutMs: Number(env.OPTIMIZER_TIMEOUT_MS ?? 4000),
  corsOrigin: env.CORS_ORIGIN ?? "http://localhost:3000",
  notifyFailureRate: Number(env.NOTIFY_FAILURE_RATE ?? 0.2),
  delayJobIntervalMs: Number(env.DELAY_JOB_INTERVAL_MS ?? 60000),
  isTest: env.NODE_ENV === "test" || env.VITEST === "true",
};
