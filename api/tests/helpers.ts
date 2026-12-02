import request from "supertest";
import { createApp } from "../src/app.js";
import { one } from "../src/db.js";

export const app = createApp();
export const api = () => request(app);

const cache = new Map<string, string>();
export async function tokenFor(email: string) {
  if (!cache.has(email)) {
    const r = await api().post("/api/v1/auth/login").send({ email, password: "Password123!" });
    cache.set(email, r.body.data.accessToken);
  }
  return `Bearer ${cache.get(email)}`;
}
export const as = {
  dispatcher: () => tokenFor("dispatcher@routesphere.dev"),
  admin: () => tokenFor("admin@routesphere.dev"),
  customer: () => tokenFor("customer@routesphere.dev"),
  otherCustomer: () => tokenFor("nimbus@example.com"),
  driver: () => tokenFor("driver@routesphere.dev"),
  otherDriver: () => tokenFor("suresh@routesphere.dev"),
  warehouse: () => tokenFor("warehouse@routesphere.dev"),
};

export const futureIso = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

/** Create a fresh shipment owned by the demo customer. */
export async function newShipment(weightKg = 10) {
  const r = await api().post("/api/v1/shipments").set("authorization", await as.customer()).send({
    originWarehouseId: 1, destAddress: "12, Saket, New Delhi", destLat: 28.5245, destLng: 77.2066,
    recipientName: "Test Recipient", weightKg, promisedBy: futureIso(6),
  });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  return r.body.data as { id: number; tracking_code: string; status: string };
}

/** Driver id + an available vehicle with lots of capacity for assignment tests. */
export async function freeDriverAndVehicle() {
  const d = await one<{ id: number }>("SELECT d.id FROM drivers d JOIN users u ON u.id = d.user_id WHERE u.email = 'driver@routesphere.dev'");
  const v = await one<{ id: number }>("SELECT id FROM vehicles WHERE plate = 'HR 26 EH 5543'"); // 6000 kg truck
  return { driverId: d!.id, vehicleId: v!.id };
}

export async function assigned(weightKg = 10) {
  const s = await newShipment(weightKg);
  const { driverId, vehicleId } = await freeDriverAndVehicle();
  const r = await api().post(`/api/v1/shipments/${s.id}/assign`).set("authorization", await as.dispatcher()).send({ driverId, vehicleId });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  return s;
}

export async function setStatus(id: number, status: string) {
  return api().patch(`/api/v1/shipments/${id}/status`).set("authorization", await as.dispatcher()).send({ status });
}
