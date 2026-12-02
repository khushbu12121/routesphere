"use client";
import clsx from "clsx";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Clock, ExternalLink, Gauge, Pause, Play, Radar, Route, Search, Sparkles, Truck } from "lucide-react";
import { api } from "@/lib/api";
import { isOps, useAuth } from "@/lib/auth";
import { fmtTime, relative } from "@/lib/format";
import { useToast } from "@/lib/toast";
import { useRefreshShipments } from "@/components/ShipmentActions";
import { ShipmentDrawer } from "@/components/ShipmentDrawer";
import { TrackingMap } from "@/components/TrackingMap";
import { Button, Card, CardHeader, Empty, ErrorState, Input, PageHeader, Select, Spinner, StatusBadge } from "@/components/ui";

export default function TrackingPage() {
  const { user } = useAuth();
  const ops = isOps(user);
  const toast = useToast();
  const refresh = useRefreshShipments();
  const [selected, setSelected] = useState<number | null>(null);
  const [drawer, setDrawer] = useState<number | null>(null);
  const [filter, setFilter] = useState("");
  const [playing, setPlaying] = useState(false);
  const [vehicleId, setVehicleId] = useState<string>("");

  const live = useQuery({ queryKey: ["live"], queryFn: () => api<any[]>("/tracking/live"), refetchInterval: playing ? 4000 : 15_000 });
  const warehouses = useQuery({ queryKey: ["warehouses"], queryFn: () => api<any[]>("/meta/warehouses") });
  const detail = useQuery({ queryKey: ["shipment", selected], queryFn: () => api<any>(`/shipments/${selected}`), enabled: selected !== null, refetchInterval: playing ? 4000 : 15_000 });
  const plans = useQuery({ queryKey: ["routes"], queryFn: () => api<any[]>("/routes") });

  const shipments = useMemo(() => live.data ?? [], [live.data]);
  const sel = shipments.find((s) => s.id === selected);
  const vehicles = useMemo(() => {
    const m = new Map<number, { id: number; plate: string; driver: string; count: number }>();
    for (const s of shipments) if (s.vehicle_id) {
      const v = m.get(s.vehicle_id) ?? { id: s.vehicle_id, plate: s.plate, driver: s.driver_name, count: 0 };
      v.count++; m.set(s.vehicle_id, v);
    }
    return [...m.values()];
  }, [shipments]);

  useEffect(() => {
    // Default selection: first moving shipment.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (selected === null && shipments.length) setSelected((shipments.find((s) => s.status === "in_transit") ?? shipments[0]).id);
  }, [shipments, selected]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (sel?.vehicle_id && !vehicleId) setVehicleId(String(sel.vehicle_id));
  }, [sel, vehicleId]);

  const simulate = useMutation({
    mutationFn: (p: { id: number; steps: number }) => api<any>("/tracking/simulate", { method: "POST", json: { shipmentId: p.id, steps: p.steps } }),
    onSuccess: () => refresh(),
    onError: (e: Error) => { setPlaying(false); toast("error", e.message); },
  });
  const simRef = useRef(simulate);
  useEffect(() => { simRef.current = simulate; });
  useEffect(() => {
    if (!playing || !selected) return;
    const t = setInterval(() => { if (!simRef.current.isPending) simRef.current.mutate({ id: selected, steps: 1 }); }, 3000);
    return () => clearInterval(t);
  }, [playing, selected]);
  useEffect(() => {
    // Auto-stop when the shipment can no longer move.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (playing && sel && !["assigned", "picked_up", "in_transit", "delayed"].includes(sel.status)) { setPlaying(false); toast("success", `${sel.tracking_code} reached its destination area — now ${sel.status.replace(/_/g, " ")}`); }
  }, [playing, sel, toast]);

  const optimize = useMutation({
    mutationFn: () => api<any>("/routes/optimize", { method: "POST", json: { vehicleId: Number(vehicleId) } }),
    onSuccess: (r) => { toast("success", `Route optimized: ${r.sequence.length} stops · ${r.total_distance_km} km · ${Math.round(r.total_duration_min)} min`); refresh(); },
    onError: (e: Error) => toast("error", e.message),
  });
  const delays = useMutation({
    mutationFn: () => api<any>("/tracking/detect-delays", { method: "POST" }),
    onSuccess: (r) => { toast("success", r.delayed.length ? `${r.delayed.length} shipment(s) flagged as delayed` : "No new delays detected"); refresh(); },
    onError: (e: Error) => toast("error", e.message),
  });

  const plan = plans.data?.find((p) => String(p.vehicle_id) === vehicleId);
  const planStart = useMemo(() => {
    const onVehicle = shipments.filter((s) => String(s.vehicle_id) === vehicleId && s.current_lat != null)
      .sort((a, b) => +new Date(b.last_location_at) - +new Date(a.last_location_at))[0];
    return onVehicle ? { lat: onVehicle.current_lat, lng: onVehicle.current_lng } : null;
  }, [shipments, vehicleId]);
  const visible = shipments.filter((s) => !filter || `${s.tracking_code} ${s.plate ?? ""} ${s.driver_name ?? ""} ${s.dest_address}`.toLowerCase().includes(filter.toLowerCase()));
  const events = detail.data?.events ? [...detail.data.events].reverse() : undefined;
  const lastEvent = detail.data?.events?.find((e: any) => !e.out_of_order && !e.anomaly);

  return (
    <>
      <PageHeader title="Live dispatch" subtitle="Simulated GPS tracking, ETAs and route planning for active shipments."
        actions={ops && <Button icon={<Radar className="h-4 w-4" />} loading={delays.isPending} onClick={() => delays.mutate()}>Run delay check</Button>} />

      {live.isLoading ? <Spinner /> : live.error ? <ErrorState error={live.error} onRetry={live.refetch} /> : (
        <div className="grid gap-5 xl:grid-cols-[1fr_360px]">
          <div className="space-y-5">
            <Card className="p-3">
              <TrackingMap className="aspect-[16/11] max-h-[640px]" shipments={shipments} selectedId={selected} onSelect={setSelected}
                trail={events} warehouses={warehouses.data}
                route={plan && planStart ? { start: planStart, stops: plan.stops.filter((s: any) => s.status === "pending") } : null} />
            </Card>

            <Card>
              <CardHeader title="Route planning" subtitle="Sequence a vehicle's pending deliveries with the Python optimizer (capacity + delivery windows)" icon={<Route className="h-4 w-4" />}
                action={ops && <div className="flex gap-2">
                  <Select className="h-8 w-56 text-xs" value={vehicleId} onChange={(e) => setVehicleId(e.target.value)} aria-label="Vehicle">
                    <option value="">Select vehicle…</option>
                    {vehicles.map((v) => <option key={v.id} value={v.id}>{v.plate} — {v.count} stop{v.count > 1 ? "s" : ""}</option>)}
                  </Select>
                  <Button size="sm" variant="primary" icon={<Sparkles className="h-3.5 w-3.5" />} disabled={!vehicleId} loading={optimize.isPending} onClick={() => optimize.mutate()}>Optimize</Button>
                </div>} />
              {!vehicleId ? <Empty title="Choose a vehicle to see or plan its route" /> : !plan ? (
                <Empty icon={<Route className="h-5 w-5" />} title="No route plan yet for this vehicle" hint={ops ? "Click Optimize to compute the delivery sequence." : undefined} />
              ) : (
                <div className="p-4">
                  <div className="mb-3 grid grid-cols-3 gap-3 text-center">
                    <Stat label="Distance" value={`${plan.total_distance_km} km`} />
                    <Stat label="Duration" value={`${Math.round(plan.total_duration_min)} min`} />
                    <Stat label="Load" value={`${plan.total_load_kg} kg`} />
                  </div>
                  <ol className="space-y-1.5">
                    {plan.stops.map((st: any) => (
                      <li key={st.stop_id} className="flex items-center gap-3 rounded-lg border border-slate-100 px-3 py-2 text-[13px]">
                        <span className={clsx("grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11px] font-bold", st.status === "completed" ? "bg-emerald-100 text-emerald-700" : "bg-slate-900 text-white")}>{st.sequence}</span>
                        <span className="min-w-0 flex-1"><span className="font-mono text-xs font-semibold">{st.tracking_code}</span><span className="block truncate text-xs text-slate-500">{st.address}</span></span>
                        <StatusBadge status={st.shipment_status} />
                        <span className="num w-12 text-right text-xs text-slate-500">{fmtTime(st.planned_eta)}</span>
                      </li>
                    ))}
                  </ol>
                  {plan.warnings?.length > 0 && <div className="mt-3 space-y-1">{plan.warnings.map((w: string, i: number) => <p key={i} className="flex items-center gap-1.5 text-xs text-amber-700"><AlertTriangle className="h-3.5 w-3.5" />{w}</p>)}</div>}
                  <p className="mt-3 text-[11px] text-slate-400">Algorithm: {plan.algorithm} · planned {relative(plan.created_at)}</p>
                </div>
              )}
            </Card>
          </div>

          <div className="space-y-5">
            {sel && (
              <Card>
                <div className="p-4">
                  <div className="flex items-start justify-between">
                    <div><p className="font-mono text-[15px] font-semibold">{sel.tracking_code}</p><p className="text-xs text-slate-500">{sel.dest_address}</p></div>
                    <StatusBadge status={sel.status} />
                  </div>
                  <div className="mt-4 grid grid-cols-2 gap-2">
                    <Mini icon={<Clock className="h-3.5 w-3.5" />} label="ETA" value={fmtTime(sel.eta)} warn={sel.eta && new Date(sel.eta) > new Date(sel.promised_by)} />
                    <Mini icon={<Clock className="h-3.5 w-3.5" />} label="Promised" value={fmtTime(sel.promised_by)} />
                    <Mini icon={<Radar className="h-3.5 w-3.5" />} label="Last ping" value={relative(sel.last_location_at)} />
                    <Mini icon={<Gauge className="h-3.5 w-3.5" />} label="Speed" value={lastEvent?.speed_kmh != null ? `${lastEvent.speed_kmh} km/h` : "—"} />
                  </div>
                  <p className="mt-3 flex items-center gap-1.5 text-xs text-slate-600"><Truck className="h-3.5 w-3.5 text-slate-400" />{sel.plate ?? "No vehicle"} · {sel.driver_name ?? "No driver"}</p>
                  <div className="mt-4 flex flex-wrap gap-2">
                    {ops && ["assigned", "picked_up", "in_transit", "delayed"].includes(sel.status) && (
                      <>
                        <Button size="sm" variant={playing ? "secondary" : "primary"} icon={playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />} onClick={() => setPlaying((p) => !p)}>
                          {playing ? "Pause live feed" : "Start live feed"}
                        </Button>
                        <Button size="sm" loading={simulate.isPending && !playing} onClick={() => simulate.mutate({ id: sel.id, steps: 4 })}>+4 fixes</Button>
                      </>
                    )}
                    <Button size="sm" variant="ghost" icon={<ExternalLink className="h-3.5 w-3.5" />} onClick={() => setDrawer(sel.id)}>Details</Button>
                  </div>
                  {playing && <p className="mt-2 flex items-center gap-1.5 text-[11px] text-blue-700"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-blue-600" />Simulated feed: one GPS fix every 3s via the ingestion API</p>}
                </div>
              </Card>
            )}

            <Card>
              <CardHeader title="Active shipments" subtitle={`${shipments.length} on the road or awaiting pickup`} />
              <div className="border-b border-slate-100 p-2">
                <div className="relative"><Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <Input className="h-8 pl-8 text-xs" placeholder="Filter by code, vehicle, driver…" value={filter} onChange={(e) => setFilter(e.target.value)} /></div>
              </div>
              <div className="max-h-[520px] divide-y divide-slate-100 overflow-y-auto">
                {visible.length === 0 ? <Empty title="No active shipments" /> : visible.map((s) => (
                  <button key={s.id} onClick={() => { setSelected(s.id); setPlaying(false); if (s.vehicle_id) setVehicleId(String(s.vehicle_id)); }}
                    className={clsx("flex w-full items-center gap-3 px-3 py-2.5 text-left transition", s.id === selected ? "bg-brand-50" : "hover:bg-slate-50")}>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2"><span className="font-mono text-[12px] font-semibold">{s.tracking_code}</span>{s.status === "delayed" && <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />}</span>
                      <span className="block truncate text-xs text-slate-500">{s.plate ?? "—"} · {s.driver_name ?? "—"}</span>
                    </span>
                    <span className="text-right"><StatusBadge status={s.status} /><span className="num mt-0.5 block text-[11px] text-slate-400">ETA {fmtTime(s.eta)}</span></span>
                  </button>
                ))}
              </div>
            </Card>
          </div>
        </div>
      )}
      <ShipmentDrawer id={drawer} onClose={() => setDrawer(null)} />
    </>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return <div className="rounded-lg bg-slate-50 py-2"><p className="num text-[15px] font-semibold">{value}</p><p className="text-[11px] text-slate-500">{label}</p></div>;
}
function Mini({ icon, label, value, warn }: { icon: React.ReactNode; label: string; value: string; warn?: boolean }) {
  return (
    <div className="rounded-lg bg-slate-50 px-2.5 py-2">
      <p className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-wide text-slate-400">{icon}{label}</p>
      <p className={clsx("num mt-0.5 text-[13px] font-semibold", warn ? "text-amber-700" : "text-slate-800")}>{value}</p>
    </div>
  );
}
