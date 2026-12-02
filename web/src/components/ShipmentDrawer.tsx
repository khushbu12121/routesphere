"use client";
import clsx from "clsx";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { AlertTriangle, CheckCircle2, Clock, FileText, MapPin, Navigation, Package, Play, Printer, Truck, User, Warehouse, X } from "lucide-react";
import { api } from "@/lib/api";
import { isOps, isStaff, useAuth } from "@/lib/auth";
import { fmtDateTime, fmtTime, kg, relative, STATUS_ORDER, statusLabel } from "@/lib/format";
import { useToast } from "@/lib/toast";
import { AssignModal, LabelModal, ProofModal, StatusModal, useRefreshShipments } from "./ShipmentActions";
import { TrackingMap } from "./TrackingMap";
import { Button, Drawer, Empty, ErrorState, PriorityBadge, Spinner, StatusBadge, Tabs } from "./ui";

type Tab = "overview" | "timeline" | "tracking" | "proof";

export function ShipmentDrawer({ id, onClose }: { id: number | null; onClose: () => void }) {
  return <Drawer open={id !== null} onClose={onClose}>{id !== null && <DrawerBody id={id} onClose={onClose} />}</Drawer>;
}

function DrawerBody({ id, onClose }: { id: number; onClose: () => void }) {
  const { user } = useAuth();
  const toast = useToast();
  const refresh = useRefreshShipments();
  const [tab, setTab] = useState<Tab>("overview");
  const [modal, setModal] = useState<null | "assign" | "proof" | "label" | { status: string }>(null);
  const { data: s, isLoading, error, refetch } = useQuery({ queryKey: ["shipment", id], queryFn: () => api<any>(`/shipments/${id}`), refetchInterval: 15_000 });

  const simulate = useMutation({
    mutationFn: (injectFaults: boolean) => api<any>("/tracking/simulate", { method: "POST", json: { shipmentId: id, steps: 4, injectFaults } }),
    onSuccess: (r) => {
      const parts = Object.entries(r.summary).map(([k, v]) => `${v} ${k.replace("_", "-")}`).join(", ");
      toast("success", `GPS simulated: ${parts}. ETA ${fmtTime(r.eta?.eta)} (${r.source === "fallback" ? "local fallback" : "Python service"})`);
      refresh();
    },
    onError: (e: Error) => toast("error", e.message),
  });

  if (isLoading) return <Spinner />;
  if (error || !s) return <><DrawerTop onClose={onClose} /><ErrorState error={error} onRetry={refetch} /></>;

  const ops = isOps(user);
  const canAssign = ops && ["created", "assigned", "delayed", "failed_delivery"].includes(s.status);
  const canProof = (ops || user?.role === "driver") && ["out_for_delivery", "delayed"].includes(s.status);
  const canSimulate = ops && ["assigned", "picked_up", "in_transit", "out_for_delivery", "delayed"].includes(s.status);
  const transitions: string[] = s.allowedTransitions ?? [];
  const late = s.eta && new Date(s.eta) > new Date(s.promised_by) && !["delivered", "cancelled"].includes(s.status);

  return (
    <>
      <div className="border-b border-slate-200 px-5 pb-0 pt-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-mono text-[17px] font-semibold tracking-tight">{s.tracking_code}</h2>
              <StatusBadge status={s.status} /><PriorityBadge priority={s.priority} />
            </div>
            <p className="mt-0.5 truncate text-xs text-slate-500">{s.customer_name} · created {relative(s.created_at)}</p>
          </div>
          <button onClick={onClose} className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100" aria-label="Close"><X className="h-4 w-4" /></button>
        </div>

        <LifecycleBar status={s.status} />

        {(canAssign || canProof || canSimulate || transitions.length > 0 || isStaff(user)) && (
          <div className="flex flex-wrap gap-1.5 py-3">
            {canAssign && <Button size="sm" variant="primary" icon={<Truck className="h-3.5 w-3.5" />} onClick={() => setModal("assign")}>{s.driver_id ? "Reassign" : "Assign"}</Button>}
            {canProof && <Button size="sm" variant="primary" icon={<CheckCircle2 className="h-3.5 w-3.5" />} onClick={() => setModal("proof")}>Record delivery</Button>}
            {transitions.filter((t) => t !== "cancelled" && t !== "failed_delivery").map((t) => (
              <Button key={t} size="sm" onClick={() => setModal({ status: t })}>{statusLabel(t)}</Button>
            ))}
            {canSimulate && <Button size="sm" icon={<Play className="h-3.5 w-3.5" />} loading={simulate.isPending && !simulate.variables} onClick={() => simulate.mutate(false)}>Simulate GPS</Button>}
            {canSimulate && <Button size="sm" variant="ghost" loading={simulate.isPending && simulate.variables} onClick={() => simulate.mutate(true)} title="Also sends a duplicate and a late (out-of-order) event">+ inject faults</Button>}
            {isStaff(user) && <Button size="sm" variant="ghost" icon={<Printer className="h-3.5 w-3.5" />} onClick={() => setModal("label")}>Label</Button>}
            {transitions.includes("failed_delivery") && <Button size="sm" variant="danger" onClick={() => setModal({ status: "failed_delivery" })}>Failed</Button>}
            {transitions.includes("cancelled") && <Button size="sm" variant="danger" onClick={() => setModal({ status: "cancelled" })}>Cancel</Button>}
          </div>
        )}
        <Tabs<Tab> value={tab} onChange={setTab} tabs={[
          { id: "overview", label: "Overview" },
          { id: "timeline", label: "Timeline", count: s.history.length },
          { id: "tracking", label: "Tracking", count: s.events?.length },
          { id: "proof", label: "Proof" },
        ]} />
      </div>

      <div className="flex-1 overflow-y-auto bg-slate-50/50 p-5">
        {tab === "overview" && (
          <div className="space-y-4">
            {late && (
              <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                <AlertTriangle className="h-4 w-4" /> Projected ETA is after the promised time.
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Info icon={<Clock className="h-4 w-4" />} label="Promised by" value={fmtDateTime(s.promised_by)} />
              <Info icon={<Navigation className="h-4 w-4" />} label="ETA" value={s.status === "delivered" ? `Delivered ${fmtDateTime(s.delivered_at)}` : fmtDateTime(s.eta)} accent={late ? "text-amber-700" : undefined} />
              <Info icon={<Package className="h-4 w-4" />} label="Weight" value={kg(s.weight_kg)} />
              <Info icon={<MapPin className="h-4 w-4" />} label="Last position" value={s.last_location_at ? relative(s.last_location_at) : "No GPS yet"} />
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="mb-3 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Route & stops</p>
              <ol className="relative space-y-4 border-l border-dashed border-slate-300 pl-5">
                {s.stops.map((st: any) => (
                  <li key={st.id} className="relative">
                    <span className={clsx("absolute -left-[27px] top-0.5 grid h-4 w-4 place-items-center rounded-full ring-4 ring-white", st.status === "completed" ? "bg-emerald-500" : "bg-slate-300")}>
                      {st.type === "pickup" ? <Warehouse className="h-2.5 w-2.5 text-white" /> : <MapPin className="h-2.5 w-2.5 text-white" />}
                    </span>
                    <p className="text-[13px] font-medium">{st.type === "pickup" ? "Pickup" : "Delivery"} · {st.address}</p>
                    <p className="text-xs text-slate-500">
                      {st.status === "completed" ? `Completed ${fmtDateTime(st.completed_at)}` : st.type === "delivery" && st.window_end ? `Window ${fmtTime(st.window_start)}–${fmtTime(st.window_end)}` : "Pending"}
                      {st.sequence && ` · Route stop #${st.sequence}, planned ${fmtTime(st.planned_eta)}`}
                    </p>
                  </li>
                ))}
              </ol>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Recipient</p>
                <p className="flex items-center gap-2 text-[13px] font-medium"><User className="h-4 w-4 text-slate-400" />{s.recipient_name}</p>
                <p className="mt-1 text-xs text-slate-500">{s.recipient_phone ?? "No phone"}</p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Dispatch</p>
                {s.driver_name || s.vehicle_plate ? (
                  <><p className="flex items-center gap-2 text-[13px] font-medium"><Truck className="h-4 w-4 text-slate-400" />{s.vehicle_plate ?? "—"}</p>
                    <p className="mt-1 text-xs text-slate-500">{s.driver_name ?? "Assigned driver"} · from {s.origin_name}</p></>
                ) : <p className="text-xs text-slate-500">Not yet assigned · from {s.origin_name}</p>}
              </div>
            </div>
          </div>
        )}

        {tab === "timeline" && (
          <ol className="relative space-y-5 border-l border-slate-200 pl-5">
            {[...s.history].reverse().map((h: any) => (
              <li key={h.id} className="relative">
                <span className="absolute -left-[25px] top-1 h-2.5 w-2.5 rounded-full bg-brand-600 ring-4 ring-slate-50" />
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={h.to_status} />
                  <span className="text-xs text-slate-400">{fmtDateTime(h.created_at)}</span>
                </div>
                <p className="mt-1 text-[13px] text-slate-700">{h.note ?? (h.from_status ? `${statusLabel(h.from_status)} → ${statusLabel(h.to_status)}` : "Created")}</p>
                {h.changed_by_name && <p className="text-xs text-slate-400">by {h.changed_by_name}</p>}
              </li>
            ))}
          </ol>
        )}

        {tab === "tracking" && (
          s.events === null ? (
            <div className="space-y-3">
              <TrackingMap fit className="aspect-[4/3]" shipments={[s]} selectedId={s.id} />
              <p className="text-xs text-slate-500">For privacy, customers see the latest position only — the full GPS history is restricted to operations staff.</p>
            </div>
          ) : (
            <div className="space-y-3">
              <TrackingMap fit className="aspect-[4/3]" shipments={[s]} selectedId={s.id} trail={[...s.events].reverse()} />
              {s.events.length === 0 ? <Empty title="No GPS events yet" hint={canSimulate ? "Use “Simulate GPS” to send simulated fixes." : undefined} /> : (
                <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-500"><tr><th className="px-3 py-2 text-left">Recorded</th><th className="px-3 py-2 text-left">Position</th><th className="px-3 py-2 text-left">Speed</th><th className="px-3 py-2 text-left">Flags</th></tr></thead>
                    <tbody>
                      {s.events.slice(0, 40).map((e: any) => (
                        <tr key={e.id} className="border-t border-slate-100">
                          <td className="num px-3 py-1.5">{fmtTime(e.recorded_at)}</td>
                          <td className="num px-3 py-1.5 font-mono text-slate-600">{e.lat.toFixed(4)}, {e.lng.toFixed(4)}</td>
                          <td className="num px-3 py-1.5">{e.speed_kmh ?? "—"} {e.speed_kmh != null && "km/h"}</td>
                          <td className="px-3 py-1.5">
                            {e.out_of_order && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-amber-800">out-of-order</span>}
                            {e.anomaly && <span className="rounded bg-rose-100 px-1.5 py-0.5 text-rose-700">{e.anomaly.split(":")[0]}</span>}
                            {!e.out_of_order && !e.anomaly && <span className="text-slate-400">{e.source}</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )
        )}

        {tab === "proof" && (
          s.proof ? (
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex items-center gap-2 text-emerald-700"><CheckCircle2 className="h-5 w-5" /><p className="font-medium">Delivered</p></div>
              <dl className="mt-3 grid grid-cols-2 gap-3 text-[13px]">
                <div><dt className="text-xs text-slate-500">Received by</dt><dd className="font-medium">{s.proof.recipient_name}</dd></div>
                <div><dt className="text-xs text-slate-500">Delivered at</dt><dd className="font-medium">{fmtDateTime(s.proof.delivered_at)}</dd></div>
                <div className="col-span-2"><dt className="text-xs text-slate-500">Notes</dt><dd>{s.proof.notes ?? "—"}</dd></div>
              </dl>
              {s.proof.image_data ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={s.proof.image_data} alt="Proof of delivery" className="mt-3 max-h-56 rounded-lg border border-slate-200" />
              ) : <p className="mt-3 text-xs text-slate-400">No image attached.</p>}
            </div>
          ) : <Empty icon={<FileText className="h-5 w-5" />} title="No proof of delivery yet" hint={canProof ? "Use “Record delivery” when the parcel is handed over." : "Proof is captured when the shipment is delivered."} />
        )}
      </div>

      {modal === "assign" && <AssignModal open shipment={s} onClose={() => setModal(null)} />}
      {modal === "proof" && <ProofModal open shipment={s} onClose={() => setModal(null)} />}
      {modal === "label" && <LabelModal open shipmentId={s.id} onClose={() => setModal(null)} />}
      {modal && typeof modal === "object" && <StatusModal open shipment={s} target={modal.status} onClose={() => setModal(null)} />}
    </>
  );
}

function DrawerTop({ onClose }: { onClose: () => void }) {
  return <div className="flex justify-end p-3"><button onClick={onClose} className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100" aria-label="Close"><X className="h-4 w-4" /></button></div>;
}

function Info({ icon, label, value, accent }: { icon: React.ReactNode; label: string; value: React.ReactNode; accent?: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3">
      <p className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-slate-400">{icon}{label}</p>
      <p className={clsx("num mt-1 text-[13px] font-semibold", accent ?? "text-slate-800")}>{value}</p>
    </div>
  );
}

export function LifecycleBar({ status }: { status: string }) {
  const exceptional = ["delayed", "failed_delivery", "cancelled"].includes(status);
  const idx = STATUS_ORDER.indexOf(status);
  return (
    <div className="mt-4">
      <div className="flex items-center gap-1">
        {STATUS_ORDER.map((st, i) => (
          <div key={st} className="flex-1">
            <div className={clsx("h-1.5 rounded-full", idx >= i ? (status === "delivered" ? "bg-emerald-500" : "bg-brand-600") : "bg-slate-200")} />
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex justify-between text-[10px] font-medium text-slate-400">
        {STATUS_ORDER.map((st, i) => <span key={st} className={clsx(idx === i && "text-slate-800", "hidden sm:inline")}>{statusLabel(st)}</span>)}
        {exceptional && <span className="text-amber-700 sm:hidden">{statusLabel(status)}</span>}
      </div>
      {exceptional && <p className="mt-1 hidden text-[11px] font-medium text-amber-700 sm:block">Exception state: {statusLabel(status)}</p>}
    </div>
  );
}
