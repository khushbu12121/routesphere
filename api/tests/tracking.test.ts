import { afterEach, describe, expect, it, vi } from "vitest";
import { api, as, assigned, newShipment, setStatus } from "./helpers.js";
import { one } from "../src/db.js";

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const post = async (body: object, token?: string) =>
  api().post("/api/v1/tracking/events").set("authorization", token ?? (await as.dispatcher())).send(body);

async function inTransit() {
  const s = await assigned();
  await setStatus(s.id, "picked_up");
  await setStatus(s.id, "in_transit");
  return s;
}

describe("GPS ingestion", () => {
  it("accepts a valid event and updates the latest position", async () => {
    const s = await inTransit();
    const r = await post({ eventId: "e1", shipmentId: s.id, lat: 28.55, lng: 77.25, recordedAt: minutesAgo(5) });
    expect(r.status).toBe(202);
    expect(r.body.data.results[0].outcome).toBe("accepted");
    const row = await one<any>("SELECT current_lat, current_lng FROM shipments WHERE id = $1", [s.id]);
    expect([row.current_lat, row.current_lng]).toEqual([28.55, 77.25]);
  });

  it.each([
    [{ lat: 91, lng: 77 }, "lat"],
    [{ lat: 28, lng: -181 }, "lng"],
    [{ lat: 0, lng: 0 }, "lat"],
  ])("rejects impossible coordinates %o", async (coords, path) => {
    const s = await inTransit();
    const r = await post({ eventId: "bad", shipmentId: s.id, ...coords, recordedAt: minutesAgo(1) });
    expect(r.status).toBe(422);
    expect(r.body.error.details[0].path).toBe(path);
  });

  it("rejects timestamps in the future", async () => {
    const s = await inTransit();
    const r = await post({ eventId: "f", shipmentId: s.id, lat: 28.5, lng: 77.2, recordedAt: new Date(Date.now() + 3600_000).toISOString() });
    expect(r.status).toBe(422);
  });

  it("treats a re-delivered event id as a duplicate (stored once)", async () => {
    const s = await inTransit();
    const ev = { eventId: "dup-1", shipmentId: s.id, lat: 28.55, lng: 77.25, recordedAt: minutesAgo(3) };
    await post(ev);
    const r = await post(ev);
    expect(r.body.data.results[0].outcome).toBe("duplicate");
    const n = await one<{ n: number }>("SELECT COUNT(*)::int AS n FROM gps_events WHERE shipment_id = $1 AND event_id = 'dup-1'", [s.id]);
    expect(n!.n).toBe(1);
  });

  it("stores out-of-order events but never moves the latest position backwards", async () => {
    const s = await inTransit();
    await post({ eventId: "new", shipmentId: s.id, lat: 28.56, lng: 77.26, recordedAt: minutesAgo(2) });
    const r = await post({ eventId: "old", shipmentId: s.id, lat: 28.50, lng: 77.20, recordedAt: minutesAgo(10) });
    expect(r.body.data.results[0].outcome).toBe("out_of_order");
    const row = await one<any>("SELECT current_lat FROM shipments WHERE id = $1", [s.id]);
    expect(row.current_lat).toBe(28.56);
    const stored = await one<any>("SELECT out_of_order FROM gps_events WHERE shipment_id = $1 AND event_id = 'old'", [s.id]);
    expect(stored.out_of_order).toBe(true);
  });

  it("processes a mixed batch event-by-event", async () => {
    const s = await inTransit();
    const r = await post({ events: [
      { eventId: "b1", shipmentId: s.id, lat: 28.55, lng: 77.25, recordedAt: minutesAgo(6) },
      { eventId: "b2", shipmentId: s.id, lat: 28.551, lng: 77.251, recordedAt: minutesAgo(5) },
      { eventId: "b1", shipmentId: s.id, lat: 28.55, lng: 77.25, recordedAt: minutesAgo(6) },
      { eventId: "b0", shipmentId: s.id, lat: 28.549, lng: 77.249, recordedAt: minutesAgo(9) },
    ] });
    expect(r.body.data.summary).toEqual({ accepted: 2, duplicate: 1, out_of_order: 1 });
  });

  it("flags physically impossible jumps as anomalies", async () => {
    const s = await inTransit();
    await post({ eventId: "a", shipmentId: s.id, lat: 28.55, lng: 77.25, recordedAt: minutesAgo(3) });
    const r = await post({ eventId: "glitch", shipmentId: s.id, lat: 19.07, lng: 72.87, recordedAt: minutesAgo(2) }); // Mumbai, 1 min later
    expect(r.body.data.results[0].outcome).toBe("anomaly");
    const row = await one<any>("SELECT current_lat FROM shipments WHERE id = $1", [s.id]);
    expect(row.current_lat).toBe(28.55);
  });

  it("rejects GPS for shipments that are not trackable", async () => {
    const s = await newShipment();
    const r = await post({ eventId: "x", shipmentId: s.id, lat: 28.5, lng: 77.2, recordedAt: minutesAgo(1) });
    expect(r.status).toBe(409);
  });

  it("only the assigned driver may report location; customers may not", async () => {
    const s = await inTransit();
    const ev = { eventId: "drv", shipmentId: s.id, lat: 28.55, lng: 77.25, recordedAt: minutesAgo(1) };
    expect((await post(ev, await as.otherDriver())).status).toBe(404);
    expect((await post(ev, await as.customer())).status).toBe(403);
    expect((await post(ev, await as.driver())).status).toBe(202);
  });

  it("ETA falls back to a local estimate when the Python service is down", async () => {
    const s = await inTransit();
    const r = await api().get(`/api/v1/shipments/${s.id}/eta`).set("authorization", await as.customer());
    expect(r.status).toBe(200);
    expect(r.body.data.source).toBe("fallback");
    expect(new Date(r.body.data.eta).getTime()).toBeGreaterThan(Date.now());
  });

  it("simulation (fallback path) moves the shipment and injected faults are handled", async () => {
    const s = await assigned();
    const r = await api().post("/api/v1/tracking/simulate").set("authorization", await as.dispatcher()).send({ shipmentId: s.id, steps: 3, injectFaults: true });
    expect(r.status).toBe(200);
    expect(r.body.data.summary).toMatchObject({ accepted: 3, duplicate: 1, out_of_order: 1 });
    const row = await one<any>("SELECT status, current_lat FROM shipments WHERE id = $1", [s.id]);
    expect(row.status).toBe("in_transit");
    expect(row.current_lat).not.toBeNull();
  });
});

describe("route optimization via Python service", () => {
  afterEach(() => vi.restoreAllMocks());

  it("persists the optimized stop order returned by the service", async () => {
    const a = await assigned(); const b = await assigned();
    const vehicle = await one<{ vehicle_id: number }>("SELECT vehicle_id FROM shipment_assignments WHERE shipment_id = $1 AND active", [a.id]);
    const stops = await one<{ ids: number[] }>(
      `SELECT array_agg(st.id ORDER BY st.id) AS ids FROM stops st JOIN shipment_assignments x ON x.shipment_id = st.shipment_id AND x.active
        WHERE x.vehicle_id = $1 AND st.type = 'delivery' AND st.status = 'pending'`, [vehicle!.vehicle_id]);
    const reversed = [...stops!.ids].reverse();
    const realFetch = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      if (String(url).endsWith("/optimize")) {
        return new Response(JSON.stringify({
          algorithm: "nearest-neighbour+time-windows+2opt", unassigned: [], warnings: [], total_distance_km: 12.5, total_duration_min: 60, total_load_kg: 20,
          sequence: reversed.map((id, i) => ({ stop_id: String(id), order: i + 1, arrival: new Date(Date.now() + (i + 1) * 600_000).toISOString(), leg_distance_km: 2, late_by_min: 0, load_after_kg: 0 })),
        }), { status: 200, headers: { "content-type": "application/json" } });
      }
      return realFetch(url as any, init);
    });
    const r = await api().post("/api/v1/routes/optimize").set("authorization", await as.dispatcher()).send({ vehicleId: vehicle!.vehicle_id });
    expect(r.status).toBe(201);
    const first = await one<any>("SELECT sequence, route_plan_id FROM stops WHERE id = $1", [reversed[0]]);
    expect(first.sequence).toBe(1);
    expect(first.route_plan_id).toBe(r.body.data.plan.id);
    void b;
  });

  it("returns 503 with a safe message when the route service is unavailable", async () => {
    const s = await assigned();
    const vehicle = await one<{ vehicle_id: number }>("SELECT vehicle_id FROM shipment_assignments WHERE shipment_id = $1 AND active", [s.id]);
    const r = await api().post("/api/v1/routes/optimize").set("authorization", await as.dispatcher()).send({ vehicleId: vehicle!.vehicle_id });
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe("ROUTE_SERVICE_UNAVAILABLE");
    expect(JSON.stringify(r.body)).not.toMatch(/stack|at .*\.ts/);
  });

  it("validates the request", async () => {
    const r = await api().post("/api/v1/routes/optimize").set("authorization", await as.dispatcher()).send({ vehicleId: "abc" });
    expect(r.status).toBe(422);
  });
});

describe("vehicle-level position", () => {
  it("a fix for one parcel moves every loaded parcel on the same vehicle", async () => {
    const a = await inTransit();
    const b = await inTransit(); // same demo driver + truck (see helpers)
    await post({ eventId: "veh-1", shipmentId: a.id, lat: 28.58, lng: 77.22, recordedAt: minutesAgo(1) });
    const row = await one<any>("SELECT current_lat, current_lng FROM shipments WHERE id = $1", [b.id]);
    expect([row.current_lat, row.current_lng]).toEqual([28.58, 77.22]);
    const events = await one<{ n: number }>("SELECT COUNT(*)::int AS n FROM gps_events WHERE shipment_id = $1", [b.id]);
    expect(events!.n).toBe(0); // history is not duplicated
  });
});
