import { callOptimizer } from "./optimizerClient.js";
import { haversineKm } from "./geo.js";
import { log } from "../lib/logger.js";

export const ROAD_FACTOR = 1.3; // straight-line → road distance approximation
export const SPEED_BY_TYPE: Record<string, number> = { bike: 30, van: 28, truck: 22 }; // urban avg km/h

type Pt = { lat: number; lng: number };
export interface EtaResult { eta: string; remainingKm: number; source: "python-service" | "fallback" }

/**
 * ETA is computed by the FastAPI service. If it is down, we degrade gracefully to the same
 * formula locally and label the result `fallback` so the UI/operator can tell.
 */
export async function estimateEta(from: Pt, to: Pt, vehicleType = "van", at = new Date()): Promise<EtaResult> {
  const speed = SPEED_BY_TYPE[vehicleType] ?? 28;
  try {
    const r = await callOptimizer<{ final_eta: string; total_distance_km: number }>("/eta", {
      position: from, stops: [{ id: "dest", lat: to.lat, lng: to.lng, service_min: 5 }], avg_speed_kmh: speed, departure_time: at.toISOString(),
    }, { retries: 0 });
    return { eta: r.final_eta, remainingKm: r.total_distance_km, source: "python-service" };
  } catch (e) {
    log("warn", "eta_fallback", { reason: (e as Error).message });
    const km = haversineKm(from, to) * ROAD_FACTOR;
    return { eta: new Date(at.getTime() + ((km / speed) * 60 + 5) * 60_000).toISOString(), remainingKm: Math.round(km * 100) / 100, source: "fallback" };
  }
}
