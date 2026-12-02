"use client";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Clock, MapPin, Plus, Search } from "lucide-react";
import { apiList } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDateTime, relative } from "@/lib/format";
import { CreateShipmentModal } from "@/components/CreateShipmentModal";
import { LifecycleBar, ShipmentDrawer } from "@/components/ShipmentDrawer";
import { Button, Card, Empty, ErrorState, Input, PageHeader, Spinner, StatusBadge } from "@/components/ui";

const ACTIVE = ["created", "assigned", "picked_up", "in_transit", "out_for_delivery", "delayed", "failed_delivery"];

export default function CustomerTrackPage() {
  const { user } = useAuth();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const [booking, setBooking] = useState(false);
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["my-shipments"], queryFn: () => apiList<any[]>("/shipments?pageSize=100"), refetchInterval: 20_000 });
  const rows = (data?.data ?? []).filter((s) => !q || `${s.tracking_code} ${s.recipient_name} ${s.dest_address}`.toLowerCase().includes(q.toLowerCase()));
  const active = rows.filter((s) => ACTIVE.includes(s.status));
  const past = rows.filter((s) => !ACTIVE.includes(s.status));

  return (
    <>
      <PageHeader title="My shipments" subtitle={`${user?.name} · track deliveries in real time`}
        actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setBooking(true)}>Book a shipment</Button>} />
      <div className="relative mb-4 max-w-md">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <Input className="pl-9" placeholder="Search by tracking code or recipient" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search my shipments" />
      </div>
      {isLoading ? <Spinner /> : error ? <ErrorState error={error} onRetry={refetch} /> : rows.length === 0 ? <Card><Empty title="No shipments found" /></Card> : (
        <div className="space-y-6">
          <section>
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">In progress · {active.length}</h2>
            {active.length === 0 ? <Card><Empty title="Nothing on the way right now" /></Card> : (
              <div className="grid gap-3 lg:grid-cols-2">
                {active.map((s) => (
                  <Card key={s.id} className="cursor-pointer p-4 transition hover:border-brand-500/40 hover:shadow-md">
                    <button className="w-full text-left" onClick={() => setOpen(s.id)}>
                      <div className="flex items-center justify-between"><span className="font-mono text-[14px] font-semibold">{s.tracking_code}</span><StatusBadge status={s.status} /></div>
                      <p className="mt-1 flex items-center gap-1.5 text-[13px] text-slate-600"><MapPin className="h-3.5 w-3.5 text-slate-400" />{s.dest_address}</p>
                      <LifecycleBar status={s.status} />
                      <div className="mt-3 flex flex-wrap gap-x-4 text-xs text-slate-500">
                        {s.status === "failed_delivery"
                          ? <span className="text-rose-600">Delivery attempt failed — our team will contact you to reschedule</span>
                          : <span className="flex items-center gap-1"><Clock className="h-3 w-3" />Expected {fmtDateTime(s.eta ?? s.promised_by)}</span>}
                        {s.last_location_at && <span>Last seen {relative(s.last_location_at)}</span>}
                      </div>
                    </button>
                  </Card>
                ))}
              </div>
            )}
          </section>
          <section>
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">History · {past.length}</h2>
            <Card className="divide-y divide-slate-100">
              {past.map((s) => (
                <button key={s.id} onClick={() => setOpen(s.id)} className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-slate-50">
                  <span><span className="font-mono text-[12px] font-semibold">{s.tracking_code}</span><span className="block text-xs text-slate-500">{s.recipient_name} · {s.dest_address}</span></span>
                  <span className="text-right"><StatusBadge status={s.status} /><span className="num mt-0.5 block text-[11px] text-slate-400">{fmtDateTime(s.delivered_at ?? s.updated_at)}</span></span>
                </button>
              ))}
            </Card>
          </section>
        </div>
      )}
      <ShipmentDrawer id={open} onClose={() => setOpen(null)} />
      {booking && <CreateShipmentModal open onClose={() => setBooking(false)} onCreated={(id) => setOpen(id)} />}
    </>
  );
}
