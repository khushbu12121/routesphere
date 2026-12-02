import { describe, expect, it } from "vitest";
import { api, as, assigned, freeDriverAndVehicle, futureIso, newShipment, setStatus } from "./helpers.js";
import { one } from "../src/db.js";

describe("shipments API", () => {
  it("creates a shipment with pickup/delivery stops and a 'created' history entry", async () => {
    const s = await newShipment();
    expect(s.status).toBe("created");
    expect(s.tracking_code).toMatch(/^RS-[A-Z0-9]{8}$/);
    const d = await api().get(`/api/v1/shipments/${s.id}`).set("authorization", await as.dispatcher());
    expect(d.body.data.stops.map((x: any) => x.type)).toEqual(["pickup", "delivery"]);
    expect(d.body.data.history[0].to_status).toBe("created");
  });

  it("rejects invalid shipment input", async () => {
    const r = await api().post("/api/v1/shipments").set("authorization", await as.dispatcher()).send({
      customerId: 4, originWarehouseId: 1, destAddress: "x", destLat: 200, destLng: 77, recipientName: "A", weightKg: -5, promisedBy: "2001-01-01",
    });
    expect(r.status).toBe(422);
    const paths = r.body.error.details.map((d: any) => d.path);
    expect(paths).toEqual(expect.arrayContaining(["destLat", "weightKg", "destAddress"]));
  });

  it("paginates and filters the list", async () => {
    const r = await api().get("/api/v1/shipments?status=delivered&pageSize=5&page=2").set("authorization", await as.dispatcher());
    expect(r.status).toBe(200);
    expect(r.body.data).toHaveLength(5);
    expect(r.body.meta.page).toBe(2);
    expect(r.body.data.every((s: any) => s.status === "delivered")).toBe(true);
  });

  it("hides other customers' shipments (404, no existence leak)", async () => {
    const s = await newShipment();
    const r = await api().get(`/api/v1/shipments/${s.id}`).set("authorization", await as.otherCustomer());
    expect(r.status).toBe(404);
    const list = await api().get("/api/v1/shipments?pageSize=100").set("authorization", await as.otherCustomer());
    expect(list.body.data.find((x: any) => x.id === s.id)).toBeUndefined();
  });

  it("customers never receive GPS history", async () => {
    const s = await assigned();
    const r = await api().get(`/api/v1/shipments/${s.id}`).set("authorization", await as.customer());
    expect(r.body.data.events).toBeNull();
    expect(r.body.data.driver_id).toBeUndefined();
  });
});

describe("status state machine", () => {
  it("rejects skipping states (created → in_transit)", async () => {
    const s = await newShipment();
    const r = await setStatus(s.id, "in_transit");
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("INVALID_TRANSITION");
  });

  it("requires proof of delivery instead of PATCH delivered", async () => {
    const s = await newShipment();
    expect((await setStatus(s.id, "delivered")).body.error.code).toBe("PROOF_REQUIRED");
  });

  it("walks the full happy path to delivered with proof", async () => {
    const s = await assigned();
    for (const st of ["picked_up", "in_transit", "out_for_delivery"]) expect((await setStatus(s.id, st)).status).toBe(200);
    const proof = await api().post(`/api/v1/shipments/${s.id}/proof`).set("authorization", await as.driver())
      .send({ recipientName: "Neha Gupta", notes: "Left at reception", imageData: "data:image/png;base64,iVBORw0KGgo=" });
    expect(proof.status).toBe(201);
    const d = await api().get(`/api/v1/shipments/${s.id}`).set("authorization", await as.dispatcher());
    expect(d.body.data.status).toBe("delivered");
    expect(d.body.data.proof.recipient_name).toBe("Neha Gupta");
    expect(d.body.data.history.map((h: any) => h.to_status)).toEqual(["created", "assigned", "picked_up", "in_transit", "out_for_delivery", "delivered"]);
    // Terminal: nothing further allowed, assignment released.
    expect((await setStatus(s.id, "in_transit")).status).toBe(409);
    expect(await one("SELECT 1 FROM shipment_assignments WHERE shipment_id = $1 AND active", [s.id])).toBeUndefined();
  });

  it("rejects proof of delivery before out_for_delivery", async () => {
    const s = await assigned();
    const r = await api().post(`/api/v1/shipments/${s.id}/proof`).set("authorization", await as.dispatcher()).send({ recipientName: "Someone" });
    expect(r.status).toBe(409);
  });

  it("enforces role-specific transitions (warehouse can only mark picked_up)", async () => {
    const s = await assigned();
    expect((await api().patch(`/api/v1/shipments/${s.id}/status`).set("authorization", await as.warehouse()).send({ status: "cancelled" })).status).toBe(403);
    expect((await api().patch(`/api/v1/shipments/${s.id}/status`).set("authorization", await as.warehouse()).send({ status: "picked_up" })).status).toBe(200);
  });

  it("drivers cannot change shipments not assigned to them", async () => {
    const s = await assigned();
    const r = await api().patch(`/api/v1/shipments/${s.id}/status`).set("authorization", await as.otherDriver()).send({ status: "picked_up" });
    expect(r.status).toBe(404);
  });
});

describe("dispatch / assignment", () => {
  it("rejects assignment beyond vehicle capacity", async () => {
    const s = await newShipment(500);
    const bike = await one<{ id: number }>("SELECT id FROM vehicles WHERE plate = 'DL 05 SE 2231'");
    const { driverId } = await freeDriverAndVehicle();
    const r = await api().post(`/api/v1/shipments/${s.id}/assign`).set("authorization", await as.dispatcher()).send({ driverId, vehicleId: bike!.id });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("CAPACITY_EXCEEDED");
  });

  it("refuses vehicles under maintenance", async () => {
    const s = await newShipment();
    const v = await one<{ id: number }>("SELECT id FROM vehicles WHERE status = 'maintenance' LIMIT 1");
    const { driverId } = await freeDriverAndVehicle();
    const r = await api().post(`/api/v1/shipments/${s.id}/assign`).set("authorization", await as.dispatcher()).send({ driverId, vehicleId: v!.id });
    expect(r.status).toBe(409);
  });

  it("serializes concurrent assignments with optimistic versioning", async () => {
    const s = await newShipment();
    const { driverId, vehicleId } = await freeDriverAndVehicle();
    const v2 = await one<{ id: number }>("SELECT id FROM vehicles WHERE plate = 'DL 03 CB 7782'");
    const token = await as.dispatcher();
    const [a, b] = await Promise.all([
      api().post(`/api/v1/shipments/${s.id}/assign`).set("authorization", token).send({ driverId, vehicleId, expectedVersion: 1 }),
      api().post(`/api/v1/shipments/${s.id}/assign`).set("authorization", token).send({ driverId, vehicleId: v2!.id, expectedVersion: 1 }),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    const active = await one<{ n: number }>("SELECT COUNT(*)::int AS n FROM shipment_assignments WHERE shipment_id = $1 AND active", [s.id]);
    expect(active!.n).toBe(1);
  });

  it("only ops roles can assign", async () => {
    const s = await newShipment();
    const { driverId, vehicleId } = await freeDriverAndVehicle();
    expect((await api().post(`/api/v1/shipments/${s.id}/assign`).set("authorization", await as.customer()).send({ driverId, vehicleId })).status).toBe(403);
  });

  it("delay detection flags overdue shipments once (idempotent) and notifies", async () => {
    const s = await assigned();
    await one("UPDATE shipments SET promised_by = now() - interval '1 minute' WHERE id = $1", [s.id]);
    const r1 = await api().post("/api/v1/tracking/detect-delays").set("authorization", await as.dispatcher());
    expect(r1.body.data.delayed).toContain(s.id);
    const r2 = await api().post("/api/v1/tracking/detect-delays").set("authorization", await as.dispatcher());
    expect(r2.body.data.delayed).not.toContain(s.id);
    const n = await one<{ n: number }>("SELECT COUNT(*)::int AS n FROM notifications WHERE shipment_id = $1 AND type = 'shipment_delayed'", [s.id]);
    expect(n!.n).toBe(2); // ops broadcast + customer
  });
});
