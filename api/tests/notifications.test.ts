import { describe, expect, it } from "vitest";
import { deliverWithRetry, notify } from "../src/services/notifier.js";
import { one } from "../src/db.js";
import { api, as } from "./helpers.js";

describe("notifications", () => {
  it("retries a flaky provider and records success", async () => {
    const id = await notify({ type: "test", title: "t", message: "m" });
    let calls = 0;
    const flaky = async () => { calls++; if (calls < 2) throw new Error("503"); return { providerMessageId: "x" }; };
    expect(await deliverWithRetry(id, { type: "test", title: "t", message: "m" }, flaky, 1)).toEqual({ status: "sent", attempts: 2 });
  });

  it("marks delivery failed after max attempts (provider outage) but keeps the in-app notification", async () => {
    const id = await notify({ type: "test", title: "t", message: "m" });
    const down = async () => { throw new Error("outage"); };
    expect(await deliverWithRetry(id, { type: "test", title: "t", message: "m" }, down, 1)).toEqual({ status: "failed", attempts: 3 });
    const row = await one<any>("SELECT channel_status, attempts FROM notifications WHERE id = $1", [id]);
    expect(row).toEqual({ channel_status: "failed", attempts: 3 });
  });

  it("scopes notifications per user and supports mark-all-read", async () => {
    const token = await as.customer();
    const r = await api().get("/api/v1/notifications").set("authorization", token);
    expect(r.status).toBe(200);
    expect(r.body.data.every((n: any) => n.user_id !== null)).toBe(true);
    await api().post("/api/v1/notifications/read-all").set("authorization", token);
    expect((await api().get("/api/v1/notifications").set("authorization", token)).body.meta.unread).toBe(0);
  });
});
