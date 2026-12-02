"use client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { CheckCircle2, Clock, MapPin, Navigation, Package, Phone, XCircle } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtTime, kg, relative, statusLabel } from "@/lib/format";
import { useToast } from "@/lib/toast";
import { ProofModal, StatusModal, useRefreshShipments } from "@/components/ShipmentActions";
import { ShipmentDrawer } from "@/components/ShipmentDrawer";
import { Button, Card, Empty, ErrorState, PageHeader, PriorityBadge, Spinner, StatusBadge } from "@/components/ui";

const NEXT: Record<string, string> = { assigned: "picked_up", picked_up: "in_transit", in_transit: "out_for_delivery", delayed: "out_for_delivery", failed_delivery: "out_for_delivery" };

export default function DriverTasksPage() {
  const { user } = useAuth();
  const toast = useToast();
  const refresh = useRefreshShipments();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["tasks"], queryFn: () => api<any[]>("/fleet/drivers/me/tasks"), refetchInterval: 20_000 });
  const [proof, setProof] = useState<any>(null);
  const [status, setStatus] = useState<{ s: any; to: string } | null>(null);
  const [drawer, setDrawer] = useState<number | null>(null);

  const advance = useMutation({
    mutationFn: (p: { id: number; to: string }) => api(`/shipments/${p.id}/status`, { method: "PATCH", json: { status: p.to, note: "Updated by driver" } }),
    onSuccess: (_d, p) => { toast("success", `Marked ${statusLabel(p.to)}`); refresh(); },
    onError: (e: Error) => toast("error", e.message),
  });
  // Driver app "GPS ping": in this demo the phone's position is simulated by moving 20% toward the drop.
  const ping = useMutation({
    mutationFn: (s: any) => {
      const fromLat = s.current_lat ?? s.origin_lat, fromLng = s.current_lng ?? s.origin_lng;
      return api<any>("/tracking/events", { method: "POST", json: {
        eventId: `drv-${s.id}-${Date.now()}`, shipmentId: s.id, source: "device", recordedAt: new Date().toISOString(), speedKmh: 24,
        lat: fromLat + (s.dest_lat - fromLat) * 0.2, lng: fromLng + (s.dest_lng - fromLng) * 0.2,
      } });
    },
    onSuccess: (r) => { toast("success", `Location sent (${r.results[0].outcome})`); refresh(); },
    onError: (e: Error) => toast("error", e.message),
  });

  const active = data ?? [];
  return (
    <>
      <PageHeader title={`Today's route, ${user?.name.split(" ")[0]}`} subtitle={active.length ? `${active.length} stop${active.length > 1 ? "s" : ""} on ${active[0].plate} · in planned order` : "Your assigned deliveries appear here."} />
      {isLoading ? <Spinner /> : error ? <ErrorState error={error} onRetry={refetch} /> : active.length === 0 ? (
        <Card><Empty icon={<Package className="h-5 w-5" />} title="No active deliveries" hint="New assignments from dispatch will show up here." /></Card>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {active.map((s, i) => (
            <Card key={s.id} className="p-4">
              <div className="flex items-start gap-3">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-slate-900 text-sm font-bold text-white">{s.sequence ?? i + 1}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <button className="font-mono text-[13px] font-semibold hover:underline" onClick={() => setDrawer(s.id)}>{s.tracking_code}</button>
                    <StatusBadge status={s.status} /><PriorityBadge priority={s.priority} />
                  </div>
                  <p className="mt-1.5 flex items-start gap-1.5 text-[13px]"><MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />{s.dest_address}</p>
                  <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
                    <span>{s.recipient_name}</span>
                    {s.recipient_phone && <a href={`tel:${s.recipient_phone.replace(/\s/g, "")}`} className="flex items-center gap-1 text-brand-600"><Phone className="h-3 w-3" />{s.recipient_phone}</a>}
                    <span>{kg(s.weight_kg)}</span>
                    <span className="flex items-center gap-1"><Clock className="h-3 w-3" />by {fmtTime(s.promised_by)} · ETA {fmtTime(s.planned_eta ?? s.eta)}</span>
                  </div>
                  {s.last_location_at && <p className="mt-1 text-[11px] text-slate-400">Last location sent {relative(s.last_location_at)}</p>}
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2 border-t border-slate-100 pt-3">
                {NEXT[s.status] && <Button size="sm" variant="primary" loading={advance.isPending && advance.variables?.id === s.id} onClick={() => advance.mutate({ id: s.id, to: NEXT[s.status] })}>Mark {statusLabel(NEXT[s.status]).toLowerCase()}</Button>}
                {["out_for_delivery", "delayed"].includes(s.status) && <Button size="sm" variant="primary" icon={<CheckCircle2 className="h-3.5 w-3.5" />} onClick={() => setProof(s)}>Deliver</Button>}
                {s.status !== "assigned" && <Button size="sm" icon={<Navigation className="h-3.5 w-3.5" />} loading={ping.isPending && ping.variables?.id === s.id} onClick={() => ping.mutate(s)}>Send location</Button>}
                {s.status === "out_for_delivery" && <Button size="sm" variant="danger" icon={<XCircle className="h-3.5 w-3.5" />} onClick={() => setStatus({ s, to: "failed_delivery" })}>Failed attempt</Button>}
              </div>
            </Card>
          ))}
        </div>
      )}
      {proof && <ProofModal open shipment={proof} onClose={() => setProof(null)} />}
      {status && <StatusModal open shipment={status.s} target={status.to} onClose={() => setStatus(null)} />}
      <ShipmentDrawer id={drawer} onClose={() => setDrawer(null)} />
    </>
  );
}
