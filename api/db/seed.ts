import bcrypt from "bcryptjs";
import { pool } from "../src/db.js";
import { LOCALITIES } from "../src/services/geo.js";

/**
 * Synthetic demo data (no real people). Deterministic PRNG so every reset looks the same.
 * All demo accounts use the password: Password123!
 */
let seedState = 42;
const rand = () => ((seedState = (seedState * 1664525 + 1013904223) % 4294967296) / 4294967296);
const pick = <T,>(arr: T[]) => arr[Math.floor(rand() * arr.length)];
const between = (a: number, b: number) => a + rand() * (b - a);
const hours = (h: number) => h * 3_600_000;

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const code = () => "RS-" + Array.from({ length: 8 }, () => CODE_ALPHABET[Math.floor(rand() * CODE_ALPHABET.length)]).join("");

export async function seed() {
  seedState = 42;
  const c = await pool.connect();
  const q = (sql: string, p: unknown[] = []) => c.query(sql, p).then((r) => r.rows);
  try {
    await c.query("BEGIN");
    await c.query(`TRUNCATE activity_log, notifications, maintenance_records, delivery_proofs, shipment_status_history, gps_events, stops,
                   route_plans, shipment_assignments, shipments, drivers, vehicles, warehouses, refresh_tokens, users RESTART IDENTITY CASCADE`);
    const pw = await bcrypt.hash("Password123!", 10);

    const mkUser = async (name: string, email: string, role: string) =>
      (await q("INSERT INTO users (name, email, password_hash, role) VALUES ($1,$2,$3,$4) RETURNING id", [name, email, pw, role]))[0].id as number;

    const admin = await mkUser("Aarav Mehta", "admin@routesphere.dev", "admin");
    const dispatcher = await mkUser("Priya Sharma", "dispatcher@routesphere.dev", "dispatcher");
    await mkUser("Rohit Verma", "warehouse@routesphere.dev", "warehouse");

    const customers: number[] = [];
    for (const [n, e] of [["Kavya Retail Pvt Ltd", "customer@routesphere.dev"], ["Nimbus Electronics", "nimbus@example.com"], ["GreenLeaf Pharmacy", "greenleaf@example.com"], ["UrbanThreads Apparel", "urbanthreads@example.com"], ["BrewBox Cafes", "brewbox@example.com"]]) {
      customers.push(await mkUser(n, e, "customer"));
    }

    const warehouses = [
      ["DEL-OKH", "Okhla Hub", "New Delhi", 28.5355, 77.2710],
      ["GGN-UDV", "Udyog Vihar Hub", "Gurugram", 28.5010, 77.0850],
      ["NOI-S63", "Noida Sector 63 Hub", "Noida", 28.6230, 77.3820],
    ];
    const whIds: number[] = [];
    for (const w of warehouses) whIds.push((await q("INSERT INTO warehouses (code,name,city,lat,lng) VALUES ($1,$2,$3,$4,$5) RETURNING id", w))[0].id);
    const whById = Object.fromEntries(warehouses.map((w, i) => [whIds[i], { name: w[1] as string, lat: w[3] as number, lng: w[4] as number }]));

    const driverNames = ["Ramesh Kumar", "Suresh Yadav", "Imran Khan", "Vikram Singh", "Deepak Rawat", "Manpreet Gill", "Arjun Nair"];
    const drivers: number[] = [];
    for (const [i, n] of driverNames.entries()) {
      const email = i === 0 ? "driver@routesphere.dev" : `${n.split(" ")[0].toLowerCase()}@routesphere.dev`;
      const uid = await mkUser(n, email, "driver");
      drivers.push((await q("INSERT INTO drivers (user_id, phone, license_no, rating) VALUES ($1,$2,$3,$4) RETURNING id",
        [uid, `+91 98${String(10000000 + i * 1234567).slice(0, 8)}`, `DL-${1420 + i}-2019${String(i).padStart(4, "0")}`, (4 + rand()).toFixed(1)]))[0].id);
    }

    const vehicleDefs = [
      ["DL 01 LA 4521", "Tata Ace Gold", "van", 750, 0], ["DL 03 CB 7782", "Mahindra Bolero Pickup", "van", 1200, 0],
      ["HR 26 DK 1190", "Ashok Leyland Dost", "truck", 2500, 1], ["HR 55 AL 3307", "Eicher Pro 2049", "truck", 4000, 1],
      ["UP 16 BT 6620", "Maruti Super Carry", "van", 600, 2], ["UP 16 CZ 0912", "Tata Intra V30", "van", 1300, 2],
      ["DL 05 SE 2231", "Hero Splendor Cargo", "bike", 40, 0], ["DL 08 SF 8810", "TVS XL100 Cargo", "bike", 30, 0],
      ["HR 26 EH 5543", "BharatBenz 1015R", "truck", 6000, 1], ["UP 16 DM 4410", "Piaggio Porter 700", "van", 700, 2],
    ] as const;
    const vehicles: { id: number; cap: number; wh: number }[] = [];
    for (const v of vehicleDefs) {
      const id = (await q("INSERT INTO vehicles (plate, model, type, capacity_kg, odometer_km, home_warehouse_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id",
        [v[0], v[1], v[2], v[3], Math.round(between(8000, 120000)), whIds[v[4]]]))[0].id;
      vehicles.push({ id, cap: v[3], wh: whIds[v[4]] });
    }

    const recipients = ["Neha Gupta", "Rahul Bansal", "Sana Qureshi", "Amit Joshi", "Pooja Malhotra", "Karan Kapoor", "Ritu Arora", "Manish Tiwari", "Anjali Desai", "Farhan Ali", "Meera Iyer", "Siddharth Rao"];
    const now = Date.now();
    const history = async (sid: number, steps: [string | null, string, number, string][]) => {
      for (const [from, to, t, note] of steps) {
        await q("INSERT INTO shipment_status_history (shipment_id, from_status, to_status, changed_by, note, created_at) VALUES ($1,$2,$3,$4,$5,$6)",
          [sid, from, to, dispatcher, note, new Date(t)]);
      }
    };

    const createShipment = async (o: { status: string; createdAt: number; promisedBy: number; deliveredAt?: number; driver?: number; vehicle?: { id: number; wh: number }; activeAssign?: boolean; weight?: number; priority?: string }) => {
      const loc = pick(LOCALITIES);
      const wh = o.vehicle?.wh ?? pick(whIds);
      const weight = o.weight ?? Math.round(between(2, 180));
      const dest = { lat: loc.lat + between(-0.006, 0.006), lng: loc.lng + between(-0.006, 0.006) };
      const recipient = pick(recipients);
      const [s] = await q(
        `INSERT INTO shipments (tracking_code, customer_id, origin_warehouse_id, dest_address, dest_lat, dest_lng, recipient_name, recipient_phone, weight_kg, priority, status, promised_by, created_at, updated_at, delivered_at, window_start)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
        [code(), pick(customers), wh, `${Math.floor(between(1, 220))}, ${loc.name}`, dest.lat, dest.lng, recipient, `+91 9${Math.floor(between(100000000, 999999999))}`,
          weight, o.priority ?? pick(["standard", "standard", "standard", "express", "critical"]), o.status, new Date(o.promisedBy), new Date(o.createdAt),
          new Date(o.deliveredAt ?? Math.min(now, o.createdAt + hours(2))), o.deliveredAt ? new Date(o.deliveredAt) : null, null]);
      await q("INSERT INTO stops (shipment_id, type, address, lat, lng, status) VALUES ($1,'pickup',$2,$3,$4,$5)",
        [s.id, whById[wh].name, whById[wh].lat, whById[wh].lng, o.status === "created" || o.status === "assigned" ? "pending" : "completed"]);
      await q("INSERT INTO stops (shipment_id, type, address, lat, lng, window_start, window_end, status) VALUES ($1,'delivery',$2,$3,$4,$5,$6,$7)",
        [s.id, `${loc.name}`, dest.lat, dest.lng, null, new Date(o.promisedBy), o.status === "delivered" ? "completed" : "pending"]);
      if (o.driver && o.vehicle) {
        await q("INSERT INTO shipment_assignments (shipment_id, driver_id, vehicle_id, assigned_by, active, assigned_at, released_at) VALUES ($1,$2,$3,$4,$5,$6,$7)",
          [s.id, o.driver, o.vehicle.id, dispatcher, o.activeAssign ?? false, new Date(o.createdAt + hours(0.5)), o.activeAssign ? null : new Date(o.deliveredAt ?? o.createdAt + hours(3))]);
      }
      return { id: s.id as number, dest, wh: whById[wh], weight };
    };

    // --- Historical shipments across the last 30 days (feed the analytics) ---
    for (let i = 0; i < 64; i++) {
      const created = now - hours(between(30, 30 * 24));
      const promised = created + hours(between(6, 30));
      const roll = rand();
      const v = pick(vehicles.slice(0, 6).concat(vehicles.slice(8)));
      const d = pick(drivers);
      if (roll < 0.86) {
        const late = rand() < 0.14;
        const delivered = late ? promised + hours(between(0.5, 5)) : promised - hours(between(0.5, 5));
        const s = await createShipment({ status: "delivered", createdAt: created, promisedBy: promised, deliveredAt: Math.min(delivered, now - hours(1)), driver: d, vehicle: v });
        const t0 = created;
        await history(s.id, [[null, "created", t0, "Shipment created"], ["created", "assigned", t0 + hours(0.5), "Assigned"], ["assigned", "picked_up", t0 + hours(1.5), "Picked up at hub"],
          ["picked_up", "in_transit", t0 + hours(2), "Departed hub"], ["in_transit", "out_for_delivery", Math.min(delivered, now - hours(1)) - hours(0.7), "Near destination"],
          ["out_for_delivery", "delivered", Math.min(delivered, now - hours(1)), "Delivered"]]);
        await q("INSERT INTO delivery_proofs (shipment_id, recipient_name, notes, delivered_at, captured_by) VALUES ($1,$2,$3,$4,$5)",
          [s.id, pick(recipients), pick(["Left with reception", "Handed to recipient", "Signed at door", null]), new Date(Math.min(delivered, now - hours(1))), admin]);
        await q("UPDATE shipments SET current_lat = dest_lat, current_lng = dest_lng, last_location_at = delivered_at WHERE id = $1", [s.id]);
      } else if (roll < 0.94) {
        const s = await createShipment({ status: "failed_delivery", createdAt: created, promisedBy: promised, driver: d, vehicle: v });
        await history(s.id, [[null, "created", created, "Shipment created"], ["created", "assigned", created + hours(0.5), "Assigned"], ["assigned", "picked_up", created + hours(1), "Picked up"],
          ["picked_up", "in_transit", created + hours(1.5), "Departed hub"], ["in_transit", "out_for_delivery", created + hours(3), "Near destination"],
          ["out_for_delivery", "failed_delivery", created + hours(3.5), pick(["Recipient not available", "Address locked", "Refused by recipient"])]]);
      } else {
        const s = await createShipment({ status: "cancelled", createdAt: created, promisedBy: promised });
        await history(s.id, [[null, "created", created, "Shipment created"], ["created", "cancelled", created + hours(1), "Cancelled by customer"]]);
      }
    }

    // --- Live operations (today) ---
    // Awaiting dispatch
    for (let i = 0; i < 5; i++) {
      const created = now - hours(between(0.2, 3));
      const s = await createShipment({ status: "created", createdAt: created, promisedBy: now + hours(between(5, 12)) });
      await history(s.id, [[null, "created", created, "Shipment created"]]);
    }
    // Active fleet: vehicles 0..5 carry live shipments with distinct drivers.
    const live: { s: Awaited<ReturnType<typeof createShipment>>; status: string; progress: number }[] = [];
    // One moving parcel per vehicle so each truck has a single coherent position; extra parcels wait at the hub.
    const plan: [number, number, string, number][] = [
      // [vehicleIdx, driverIdx, status, progress 0..1]
      [0, 0, "in_transit", 0.45], [0, 0, "assigned", 0],
      [1, 1, "out_for_delivery", 0.93],
      [2, 2, "delayed", 0.5], [2, 2, "assigned", 0],
      [4, 3, "in_transit", 0.3],
      [5, 4, "picked_up", 0],
      [9, 5, "out_for_delivery", 0.88],
    ];
    for (const [vi, di, status, progress] of plan) {
      const created = now - hours(between(2, 5));
      const promised = status === "delayed" ? now - hours(0.75) : now + hours(between(2.5, 7));
      const s = await createShipment({ status, createdAt: created, promisedBy: promised, driver: drivers[di], vehicle: vehicles[vi], activeAssign: true, weight: Math.round(between(5, 90)) });
      live.push({ s, status, progress });
      const steps: [string | null, string, number, string][] = [[null, "created", created, "Shipment created"], ["created", "assigned", created + hours(0.3), `Assigned to ${driverNames[di]}`]];
      if (status !== "assigned") steps.push(["assigned", "picked_up", created + hours(0.8), "Picked up at hub"]);
      if (["in_transit", "out_for_delivery", "delayed"].includes(status)) steps.push(["picked_up", "in_transit", created + hours(1), "Departed hub"]);
      if (status === "out_for_delivery") steps.push(["in_transit", "out_for_delivery", now - hours(0.3), "Within 2 km of destination"]);
      if (status === "delayed") steps.push(["in_transit", "delayed", now - hours(0.5), "Auto-detected: Promised delivery time has passed"]);
      await history(s.id, steps);

      // GPS trail from hub toward destination, one fix per ~2 min, ending a few minutes ago.
      if (progress > 0.04) {
        const n = Math.max(3, Math.round(progress * 30));
        for (let k = 1; k <= n; k++) {
          const f = (k / n) * progress;
          const jitter = Math.sin(k * 1.7) * 0.0025 * (1 - f);
          const lat = s.wh.lat + (s.dest.lat - s.wh.lat) * f + jitter;
          const lng = s.wh.lng + (s.dest.lng - s.wh.lng) * f - jitter;
          const t = new Date(now - (n - k) * 120_000 - 180_000);
          await q("INSERT INTO gps_events (event_id, shipment_id, vehicle_id, lat, lng, speed_kmh, recorded_at, received_at, source) VALUES ($1,$2,$3,$4,$5,$6,$7,$7,'simulator')",
            [`seed-${s.id}-${k}`, s.id, vehicles[vi].id, lat, lng, Math.round(between(15, 42)), t]);
          if (k === n) await q("UPDATE shipments SET current_lat=$2, current_lng=$3, last_location_at=$4 WHERE id=$1", [s.id, lat, lng, t]);
        }
      }
      // Rough ETA: remaining straight-line distance at 28 km/h × 1.3 road factor.
      const remaining = (1 - progress) * Math.hypot((s.dest.lat - s.wh.lat) * 111, (s.dest.lng - s.wh.lng) * 98) * 1.3;
      await q("UPDATE shipments SET eta = $2 WHERE id = $1", [s.id, new Date(now + (remaining / 28) * hours(1) + 300_000)]);
      if (status !== "assigned" && status !== "picked_up") await q("UPDATE stops SET status='completed', completed_at=$2 WHERE shipment_id=$1 AND type='pickup'", [s.id, new Date(created + hours(0.8))]);
    }
    await q("UPDATE vehicles SET status='in_use' WHERE id = ANY($1)", [[0, 1, 2, 4, 5, 9].map((i) => vehicles[i].id)]);
    await q("UPDATE drivers SET status='on_duty' WHERE id = ANY($1)", [[0, 1, 2, 3, 4, 5].map((i) => drivers[i])]);
    await q("UPDATE drivers SET status='off_duty' WHERE id = $1", [drivers[6]]);
    await q("UPDATE vehicles SET status='maintenance' WHERE id = $1", [vehicles[3].id]);
    await q("UPDATE vehicles SET status='inactive' WHERE id = $1", [vehicles[7].id]);

    // --- Maintenance ---
    const today = new Date();
    const day = (d: number) => new Date(today.getTime() + d * 86400_000).toISOString().slice(0, 10);
    const mRows: [number, string, string, number, number | null, string][] = [
      [3, "repair", "in_progress", -1, 18500, "Clutch plate replacement"],
      [0, "service", "scheduled", 2, 4200, "Periodic 10,000 km service"],
      [8, "inspection", "scheduled", 5, 1500, "Annual fitness inspection"],
      [6, "tyres", "scheduled", -2, 2800, "Rear tyre worn — overdue"],
      [1, "service", "completed", -12, 3900, "Oil and filter change"],
      [2, "repair", "completed", -20, 12600, "Brake pads replaced"],
      [5, "insurance", "completed", -35, 21000, "Comprehensive policy renewal"],
      [9, "inspection", "scheduled", 12, null, "Pollution under control (PUC) check"],
    ];
    for (const [vi, type, status, offset, cost, notes] of mRows) {
      await q("INSERT INTO maintenance_records (vehicle_id, type, status, scheduled_date, completed_date, cost, notes, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
        [vehicles[vi].id, type, status, day(offset), status === "completed" ? day(offset) : null, cost, notes, admin]);
    }

    // --- Notifications (recent activity feed) ---
    const delayed = live.find((l) => l.status === "delayed")!;
    const notes: [number | null, string, string, string, number | null, string][] = [
      [null, "shipment_delayed", "Shipment delayed", "Promised delivery time has passed — re-plan or contact the customer.", delayed.s.id, "in_app"],
      [null, "maintenance_alert", "Maintenance overdue: DL 05 SE 2231", "Rear tyre replacement was due 2 days ago.", null, "sent"],
      [null, "delivery_completed", "Delivery completed", "12 deliveries completed in the last 24 hours.", null, "sent"],
      [null, "shipment_assigned", "Shipments assigned", "2 shipments assigned to Ramesh Kumar on DL 01 LA 4521.", live[0].s.id, "failed"],
    ];
    for (const [uid, type, title, msg, sid, ch] of notes) {
      await q("INSERT INTO notifications (user_id, type, title, message, shipment_id, channel_status, attempts, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7, now() - interval '20 minutes' * random())",
        [uid, type, title, msg, sid, ch, ch === "failed" ? 3 : 1]);
    }
    // Make sure the demo customer login owns at least one live shipment.
    await q("UPDATE shipments SET customer_id = $1 WHERE id = ANY($2)", [customers[0], [live[0].s.id, live[2].s.id, live[5].s.id, live[1].s.id]]);
    const driverUser = (await q("SELECT user_id FROM drivers WHERE id = $1", [drivers[0]]))[0].user_id;
    await q("INSERT INTO notifications (user_id, type, title, message, shipment_id) VALUES ($1,'shipment_assigned','New shipments on your route','You have 3 active shipments on DL 01 LA 4521.',$2)", [driverUser, live[0].s.id]);
    const custOfLive = (await q("SELECT customer_id FROM shipments WHERE id=$1", [live[0].s.id]))[0].customer_id;
    await q("INSERT INTO notifications (user_id, type, title, message, shipment_id) VALUES ($1,'in_transit','Your shipment is on the way','Track it live from your RouteSphere portal.',$2)", [custOfLive, live[0].s.id]);

    await c.query("COMMIT");
    const [{ n }] = await q("SELECT COUNT(*)::int AS n FROM shipments");
    return { shipments: n };
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}

if (process.argv[1]?.endsWith("seed.ts")) {
  seed().then((r) => { console.log(`seeded ${r.shipments} shipments. Demo password: Password123!`); return pool.end(); })
    .catch((e) => { console.error(e); process.exit(1); });
}
