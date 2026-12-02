import { describe, expect, it } from "vitest";
import { api, as } from "./helpers.js";

describe("auth & RBAC", () => {
  it("logs in with valid credentials and returns role", async () => {
    const r = await api().post("/api/v1/auth/login").send({ email: "dispatcher@routesphere.dev", password: "Password123!" });
    expect(r.status).toBe(200);
    expect(r.body.data.user.role).toBe("dispatcher");
    expect(r.body.data.accessToken).toBeTruthy();
    expect(r.headers["x-request-id"]).toBeTruthy();
  });

  it("rejects wrong password with a generic 401", async () => {
    const r = await api().post("/api/v1/auth/login").send({ email: "dispatcher@routesphere.dev", password: "nope" });
    expect(r.status).toBe(401);
    expect(r.body.error.code).toBe("INVALID_CREDENTIALS");
  });

  it("rejects malformed login input with 422", async () => {
    const r = await api().post("/api/v1/auth/login").send({ email: "not-an-email" });
    expect(r.status).toBe(422);
  });

  it("rotates refresh tokens and rejects reuse of the old one", async () => {
    const login = await api().post("/api/v1/auth/login").send({ email: "admin@routesphere.dev", password: "Password123!" });
    const old = login.body.data.refreshToken;
    const r1 = await api().post("/api/v1/auth/refresh").send({ refreshToken: old });
    expect(r1.status).toBe(200);
    const r2 = await api().post("/api/v1/auth/refresh").send({ refreshToken: old });
    expect(r2.status).toBe(401);
  });

  it("requires a token for protected routes", async () => {
    expect((await api().get("/api/v1/shipments")).status).toBe(401);
    expect((await api().get("/api/v1/shipments").set("authorization", "Bearer garbage")).status).toBe(401);
  });

  it("enforces role permissions on the server", async () => {
    expect((await api().get("/api/v1/analytics/dashboard").set("authorization", await as.customer())).status).toBe(403);
    expect((await api().get("/api/v1/fleet/vehicles").set("authorization", await as.driver())).status).toBe(403);
    expect((await api().post("/api/v1/fleet/vehicles").set("authorization", await as.dispatcher())
      .send({ plate: "DL 01 ZZ 1111", model: "Test", type: "van", capacityKg: 500 })).status).toBe(403);
    expect((await api().get("/api/v1/analytics/dashboard").set("authorization", await as.warehouse())).status).toBe(200);
  });

  it("exposes health and readiness", async () => {
    expect((await api().get("/health")).body.status).toBe("ok");
    const ready = await api().get("/ready");
    expect(ready.status).toBe(200);
    expect(ready.body.checks.database).toBe("ok");
  });
});
