"use client";
import clsx from "clsx";

/**
 * SIMULATED SCHEMATIC MAP — not a real basemap. Positions are projected from real lat/lng onto a
 * fixed Delhi-NCR frame with a few reference features (river, ring road, localities) drawn by hand.
 * Swap for Mapbox/Leaflet when a map key is configured.
 */
const B = { minLat: 28.37, maxLat: 28.76, minLng: 76.98, maxLng: 77.46 };
const W = 800;
const H = Math.round(W * ((B.maxLat - B.minLat) / ((B.maxLng - B.minLng) * Math.cos((28.55 * Math.PI) / 180))));

export const project = (lat: number, lng: number) => ({
  x: ((lng - B.minLng) / (B.maxLng - B.minLng)) * W,
  y: ((B.maxLat - lat) / (B.maxLat - B.minLat)) * H,
});

const RIVER: [number, number][] = [[28.76, 77.215], [28.71, 77.228], [28.67, 77.248], [28.62, 77.262], [28.58, 77.283], [28.54, 77.302], [28.49, 77.318], [28.44, 77.33], [28.37, 77.345]];
const PLACES: [string, number, number][] = [
  ["Rohini", 28.716, 77.116], ["Pitampura", 28.698, 77.138], ["Karol Bagh", 28.652, 77.191], ["Connaught Place", 28.6315, 77.2167],
  ["Janakpuri", 28.622, 77.088], ["Dwarka", 28.582, 77.059], ["Lajpat Nagar", 28.568, 77.243], ["Saket", 28.5245, 77.2066],
  ["Vasant Kunj", 28.52, 77.158], ["Cyber City", 28.495, 77.089], ["Gurugram", 28.459, 77.03], ["Sohna Rd", 28.412, 77.045],
  ["Noida", 28.57, 77.325], ["Noida Sec 62", 28.627, 77.365], ["Indirapuram", 28.641, 77.37], ["Faridabad", 28.395, 77.32], ["Mayur Vihar", 28.6045, 77.295],
];

export interface MapShipment {
  id: number; tracking_code: string; status: string;
  current_lat: number | null; current_lng: number | null;
  dest_lat: number; dest_lng: number; origin_lat: number; origin_lng: number;
}

const COLOR: Record<string, string> = { in_transit: "#2563eb", out_for_delivery: "#7c3aed", delayed: "#d97706", picked_up: "#0284c7", assigned: "#6366f1", failed_delivery: "#e11d48", delivered: "#059669" };

export function TrackingMap({ shipments, selectedId, onSelect, trail, route, warehouses, className, fit }: {
  shipments: MapShipment[]; selectedId?: number | null; onSelect?: (id: number) => void;
  trail?: { lat: number; lng: number; out_of_order?: boolean; anomaly?: string | null }[];
  route?: { start: { lat: number; lng: number }; stops: { lat: number; lng: number; sequence: number | null }[] } | null;
  warehouses?: { code: string; lat: number; lng: number }[];
  className?: string; fit?: boolean;
}) {
  const river = RIVER.map(([la, ln]) => project(la, ln));
  const ring = project(28.6, 77.2);
  const cleanTrail = (trail ?? []).filter((p) => !p.out_of_order && !p.anomaly);

  // Auto-fit: zoom the viewBox to the shipments + trail (used in the detail drawer). k rescales marker/label sizes.
  let vb = { x: 0, y: 0, w: W, h: H };
  if (fit && shipments.length) {
    const pts = shipments.flatMap((sh) => [project(sh.origin_lat, sh.origin_lng), project(sh.dest_lat, sh.dest_lng), ...(sh.current_lat != null ? [project(sh.current_lat, sh.current_lng!)] : [])])
      .concat(cleanTrail.map((p) => project(p.lat, p.lng)));
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    let w = Math.max(...xs) - Math.min(...xs) + 80, h = Math.max(...ys) - Math.min(...ys) + 80;
    const aspect = 4 / 3;
    if (w / h < aspect) w = h * aspect; else h = w / aspect;
    w = Math.max(w, 160); h = Math.max(h, 120);
    vb = { x: (Math.min(...xs) + Math.max(...xs)) / 2 - w / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 - h / 2, w, h };
  }
  const k = vb.w / W;

  return (
    <div className={clsx("relative overflow-hidden rounded-xl border border-slate-200 bg-[#f3f6fa]", className)}>
      <svg viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`} className="block h-full w-full" role="img" aria-label="Simulated schematic map of active shipments">
        <defs>
          <pattern id="grid" width={40 * k} height={40 * k} patternUnits="userSpaceOnUse"><path d={`M${40 * k} 0H0v${40 * k}`} fill="none" stroke="#e2e8f0" strokeWidth={k} /></pattern>
        </defs>
        <rect x={vb.x - 50} y={vb.y - 50} width={vb.w + 100} height={vb.h + 100} fill="url(#grid)" />
        {/* Reference geography (schematic) */}
        <ellipse cx={ring.x} cy={ring.y} rx={150} ry={118} fill="none" stroke="#dbe3ee" strokeWidth={9 * k} />
        <ellipse cx={ring.x} cy={ring.y} rx={150} ry={118} fill="none" stroke="#fff" strokeWidth={5 * k} />
        <path d={`M ${project(28.6, 76.98).x} ${project(28.6, 76.98).y} L ${W} ${project(28.52, 77.46).y}`} stroke="#fff" strokeWidth={5 * k} />
        <path d={`M ${project(28.76, 77.12).x} ${project(28.76, 77.12).y} L ${project(28.37, 77.02).x} ${project(28.37, 77.02).y}`} stroke="#fff" strokeWidth={5 * k} />
        <polyline points={river.map((p) => `${p.x},${p.y}`).join(" ")} fill="none" stroke="#bfdbfe" strokeWidth={10 * k} strokeLinecap="round" strokeLinejoin="round" />
        {PLACES.map(([name, la, ln]) => {
          const p = project(la, ln);
          return <g key={name}><circle cx={p.x} cy={p.y} r={2 * k} fill="#94a3b8" /><text x={p.x + 5 * k} y={p.y + 3 * k} fontSize={10 * k} fill="#94a3b8">{name}</text></g>;
        })}

        {/* Warehouses */}
        {warehouses?.map((w) => {
          const p = project(w.lat, w.lng);
          return (
            <g key={w.code}>
              <rect x={p.x - 7 * k} y={p.y - 7 * k} width={14 * k} height={14 * k} rx={3 * k} fill="#0f172a" />
              <text x={p.x} y={p.y + 3 * k} fontSize={8 * k} fill="#fff" textAnchor="middle" fontWeight="700">W</text>
              <text x={p.x + 10 * k} y={p.y - 8 * k} fontSize={10 * k} fill="#0f172a" fontWeight="600">{w.code}</text>
            </g>
          );
        })}

        {/* Planned route (optimizer output) */}
        {route && route.stops.length > 0 && (
          <g>
            <polyline points={[project(route.start.lat, route.start.lng), ...route.stops.map((r) => project(r.lat, r.lng))].map((p) => `${p.x},${p.y}`).join(" ")}
              fill="none" stroke="#0f172a" strokeOpacity=".6" strokeWidth={2 * k} strokeDasharray={`${6 * k} ${5 * k}`} />
            {route.stops.map((r, i) => {
              const p = project(r.lat, r.lng);
              return <g key={i}><circle cx={p.x} cy={p.y} r={9 * k} fill="#0f172a" /><text x={p.x} y={p.y + 3.5 * k} fontSize={10 * k} textAnchor="middle" fontWeight="700" fill="#fff">{r.sequence ?? i + 1}</text></g>;
            })}
          </g>
        )}

        {/* Shipments: origin→destination ghost line, destination pin, current position */}
        {shipments.map((s) => {
          const o = project(s.origin_lat, s.origin_lng);
          const d = project(s.dest_lat, s.dest_lng);
          const c = s.current_lat != null ? project(s.current_lat, s.current_lng!) : o;
          const color = COLOR[s.status] ?? "#64748b";
          const active = s.id === selectedId;
          return (
            <g key={s.id} className="cursor-pointer" onClick={() => onSelect?.(s.id)} opacity={selectedId && !active ? 0.35 : 1}>
              <line x1={o.x} y1={o.y} x2={d.x} y2={d.y} stroke={color} strokeOpacity=".25" strokeWidth={(active ? 2 : 1) * k} strokeDasharray={`${2 * k} ${4 * k}`} />
              <path d={`M ${d.x} ${d.y} l ${-5 * k} ${-10 * k} a ${6 * k} ${6 * k} 0 1 1 ${10 * k} 0 z`} fill={active ? color : "#fff"} stroke={color} strokeWidth={1.5 * k} />
              {active && cleanTrail.length > 1 && (
                <polyline points={cleanTrail.map((p) => { const q = project(p.lat, p.lng); return `${q.x},${q.y}`; }).join(" ")} fill="none" stroke={color} strokeWidth={3 * k} strokeLinecap="round" strokeLinejoin="round" />
              )}
              {active && trail?.filter((p) => p.out_of_order || p.anomaly).map((p, i) => {
                const q = project(p.lat, p.lng);
                return <g key={i}><circle cx={q.x} cy={q.y} r={4 * k} fill="none" stroke="#e11d48" strokeWidth={1.5 * k} /><line x1={q.x - 3 * k} y1={q.y - 3 * k} x2={q.x + 3 * k} y2={q.y + 3 * k} stroke="#e11d48" strokeWidth={1.5 * k} /></g>;
              })}
              {(s.status === "in_transit" || s.status === "out_for_delivery" || s.status === "delayed") && <circle cx={c.x} cy={c.y} r={6 * k} fill={color} className="pulse-ring" />}
              <circle cx={c.x} cy={c.y} r={(active ? 7.5 : 6) * k} fill={color} stroke="#fff" strokeWidth={2.5 * k} />
              {active && <text x={c.x + 11 * k} y={c.y + 4 * k} fontSize={11 * k} fontWeight="700" fill="#0f172a" paintOrder="stroke" stroke="#fff" strokeWidth={3 * k}>{s.tracking_code}</text>}
            </g>
          );
        })}
      </svg>
      <div className="pointer-events-none absolute left-3 top-3 rounded-md bg-white/90 px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500 shadow-sm ring-1 ring-slate-200">
        Simulated map · schematic, not a real basemap
      </div>
      <div className="pointer-events-none absolute bottom-3 left-3 flex flex-wrap gap-x-3 gap-y-1 rounded-md bg-white/90 px-2.5 py-1.5 text-[11px] text-slate-600 shadow-sm ring-1 ring-slate-200">
        {[["In transit", "#2563eb"], ["Out for delivery", "#7c3aed"], ["Delayed", "#d97706"], ["Assigned", "#6366f1"]].map(([l, c]) => (
          <span key={l} className="flex items-center gap-1"><span className="h-2 w-2 rounded-full" style={{ background: c }} />{l}</span>
        ))}
        <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full border border-rose-600" />Rejected fix</span>
      </div>
    </div>
  );
}
