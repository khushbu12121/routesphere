import { config } from "../config.js";
import { AppError } from "../lib/http.js";
import { log } from "../lib/logger.js";

/**
 * HTTP client for the Python FastAPI service with a timeout and bounded retries.
 * Only idempotent, side-effect-free calls are made (pure computations), so retrying is safe.
 */
export async function callOptimizer<T>(path: string, body: unknown, { retries = 1 } = {}): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), config.optimizerTimeoutMs);
    try {
      const res = await fetch(`${config.optimizerUrl}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      const json = await res.json().catch(() => ({}));
      if (res.status >= 400 && res.status < 500) {
        // Client errors are not retried.
        throw new AppError(422, "ROUTE_INPUT_INVALID", json?.detail?.toString?.() ?? "Route service rejected the input", json?.detail);
      }
      if (!res.ok) throw new Error(`optimizer status ${res.status}`);
      return json as T;
    } catch (e) {
      if (e instanceof AppError) throw e;
      lastErr = e;
      log("warn", "optimizer_call_failed", { path, attempt, error: (e as Error).message });
    } finally {
      clearTimeout(timer);
    }
  }
  throw new AppError(503, "ROUTE_SERVICE_UNAVAILABLE", "Route/ETA service is unavailable. Try again shortly.", { cause: (lastErr as Error)?.message });
}
