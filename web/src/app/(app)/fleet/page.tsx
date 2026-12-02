"use client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Plus, Star, Wrench } from "lucide-react";
import { api } from "@/lib/api";
import { isOps, useAuth } from "@/lib/auth";
import { fmtDate, inr, kg, statusLabel } from "@/lib/format";
import { useToast } from "@/lib/toast";
import { useRefreshShipments } from "@/components/ShipmentActions";
import { Button, Card, Empty, ErrorState, Field, Input, Modal, PageHeader, Select, Spinner, StatusBadge, Tabs, Td, Textarea, Th } from "@/components/ui";

type Tab = "vehicles" | "drivers" | "maintenance";

export default function FleetPage() {
  const { user } = useAuth();
  const [tab, setTab] = useState<Tab>("vehicles");
  const [modal, setModal] = useState<null | "vehicle" | "maintenance">(null);
  const vehicles = useQuery({ queryKey: ["fleet-vehicles"], queryFn: () => api<any[]>("/fleet/vehicles") });
  const drivers = useQuery({ queryKey: ["fleet-drivers"], queryFn: () => api<any[]>("/fleet/drivers") });
  const maintenance = useQuery({ queryKey: ["maintenance"], queryFn: () => api<any[]>("/fleet/maintenance") });

  return (
    <>
      <PageHeader title="Fleet & drivers" subtitle="Vehicle availability, live load, driver workload and maintenance."
        actions={<>
          {isOps(user) && <Button icon={<Wrench className="h-4 w-4" />} onClick={() => setModal("maintenance")}>Schedule maintenance</Button>}
          {user?.role === "admin" && <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setModal("vehicle")}>Add vehicle</Button>}
        </>} />
      <Card>
        <div className="px-4 pt-2">
          <Tabs<Tab> value={tab} onChange={setTab} tabs={[
            { id: "vehicles", label: "Vehicles", count: vehicles.data?.length },
            { id: "drivers", label: "Drivers", count: drivers.data?.length },
            { id: "maintenance", label: "Maintenance", count: maintenance.data?.filter((m) => m.status !== "completed").length },
          ]} />
        </div>
        {tab === "vehicles" && <VehiclesTable q={vehicles} canEdit={isOps(user)} />}
        {tab === "drivers" && <DriversTable q={drivers} canEdit={isOps(user)} />}
        {tab === "maintenance" && <MaintenanceTable q={maintenance} canEdit={isOps(user)} />}
      </Card>
      {modal === "vehicle" && <VehicleModal onClose={() => setModal(null)} />}
      {modal === "maintenance" && <MaintenanceModal vehicles={vehicles.data ?? []} onClose={() => setModal(null)} />}
    </>
  );
}

function useInvalidate() {
  const refresh = useRefreshShipments();
  return refresh;
}

function VehiclesTable({ q, canEdit }: { q: any; canEdit: boolean }) {
  const toast = useToast();
  const refresh = useInvalidate();
  const m = useMutation({
    mutationFn: (p: { id: number; status: string }) => api(`/fleet/vehicles/${p.id}`, { method: "PATCH", json: { status: p.status } }),
    onSuccess: () => { toast("success", "Vehicle updated"); refresh(); },
    onError: (e: Error) => toast("error", e.message),
  });
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorState error={q.error} onRetry={q.refetch} />;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[13px]">
        <thead className="bg-slate-50/70"><tr><Th>Vehicle</Th><Th>Status</Th><Th>Load</Th><Th className="hidden md:table-cell">Driver</Th><Th className="hidden lg:table-cell">Home hub</Th><Th className="hidden lg:table-cell">Next service</Th>{canEdit && <Th />}</tr></thead>
        <tbody className="divide-y divide-slate-100">
          {q.data.map((v: any) => {
            const pct = Math.min(100, (v.load_kg / v.capacity_kg) * 100);
            return (
              <tr key={v.id}>
                <Td><p className="font-mono text-[12px] font-semibold">{v.plate}</p><p className="text-xs text-slate-500">{v.model} · <span className="capitalize">{v.type}</span> · {v.odometer_km.toLocaleString("en-IN")} km</p></Td>
                <Td><StatusBadge status={v.status} /></Td>
                <Td className="min-w-[150px]">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100"><div className={`h-full rounded-full ${pct > 85 ? "bg-amber-500" : "bg-brand-600"}`} style={{ width: `${pct}%` }} /></div>
                  <p className="num mt-1 text-xs text-slate-500">{kg(v.load_kg)} / {kg(v.capacity_kg)} · {v.active_shipments} shipment{v.active_shipments === 1 ? "" : "s"}</p>
                </Td>
                <Td className="hidden md:table-cell">{v.driver_name ?? <span className="text-slate-400">—</span>}</Td>
                <Td className="hidden lg:table-cell text-slate-600">{v.home_warehouse}</Td>
                <Td className={`hidden lg:table-cell text-xs ${v.next_maintenance && new Date(v.next_maintenance) < new Date() ? "font-semibold text-rose-600" : "text-slate-600"}`}>{v.next_maintenance ? fmtDate(v.next_maintenance) : "—"}</Td>
                {canEdit && (
                  <Td className="text-right">
                    {v.status === "available" && <Button size="sm" variant="ghost" onClick={() => m.mutate({ id: v.id, status: "inactive" })}>Deactivate</Button>}
                    {v.status === "inactive" && <Button size="sm" onClick={() => m.mutate({ id: v.id, status: "available" })}>Activate</Button>}
                  </Td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function DriversTable({ q, canEdit }: { q: any; canEdit: boolean }) {
  const toast = useToast();
  const refresh = useInvalidate();
  const m = useMutation({
    mutationFn: (p: { id: number; status: string }) => api(`/fleet/drivers/${p.id}`, { method: "PATCH", json: { status: p.status } }),
    onSuccess: () => { toast("success", "Driver availability updated"); refresh(); },
    onError: (e: Error) => toast("error", e.message),
  });
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorState error={q.error} onRetry={q.refetch} />;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[13px]">
        <thead className="bg-slate-50/70"><tr><Th>Driver</Th><Th>Availability</Th><Th>Active</Th><Th className="hidden md:table-cell">Delivered</Th><Th className="hidden md:table-cell">Vehicle</Th><Th className="hidden lg:table-cell">License</Th>{canEdit && <Th />}</tr></thead>
        <tbody className="divide-y divide-slate-100">
          {q.data.map((d: any) => (
            <tr key={d.id}>
              <Td>
                <div className="flex items-center gap-2.5">
                  <span className="grid h-8 w-8 place-items-center rounded-full bg-slate-100 text-xs font-semibold text-slate-600">{d.name.split(" ").map((p: string) => p[0]).join("")}</span>
                  <div><p className="font-medium">{d.name}</p><p className="text-xs text-slate-500">{d.phone}</p></div>
                </div>
              </Td>
              <Td><StatusBadge status={d.status} /></Td>
              <Td className="num">{d.active_shipments}</Td>
              <Td className="num hidden md:table-cell">{d.delivered_count} <span className="ml-1 inline-flex items-center gap-0.5 text-xs text-amber-600"><Star className="h-3 w-3 fill-current" />{d.rating}</span></Td>
              <Td className="hidden md:table-cell font-mono text-xs">{d.current_vehicle ?? "—"}</Td>
              <Td className="hidden lg:table-cell font-mono text-xs text-slate-500">{d.license_no}</Td>
              {canEdit && (
                <Td className="text-right">
                  {d.status === "off_duty"
                    ? <Button size="sm" onClick={() => m.mutate({ id: d.id, status: "available" })}>Set available</Button>
                    : <Button size="sm" variant="ghost" disabled={d.active_shipments > 0} title={d.active_shipments ? "Reassign active shipments first" : undefined} onClick={() => m.mutate({ id: d.id, status: "off_duty" })}>Set off duty</Button>}
                </Td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MaintenanceTable({ q, canEdit }: { q: any; canEdit: boolean }) {
  const toast = useToast();
  const refresh = useInvalidate();
  const [completing, setCompleting] = useState<any>(null);
  const [cost, setCost] = useState("");
  const m = useMutation({
    mutationFn: (p: { id: number; status: string; cost?: number }) => api(`/fleet/maintenance/${p.id}`, { method: "PATCH", json: { status: p.status, cost: p.cost } }),
    onSuccess: (_d, p) => { toast("success", p.status === "completed" ? "Maintenance completed — vehicle available" : "Maintenance started — vehicle off the road"); setCompleting(null); refresh(); q.refetch(); },
    onError: (e: Error) => toast("error", e.message),
  });
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorState error={q.error} onRetry={q.refetch} />;
  if (!q.data.length) return <Empty title="No maintenance records" />;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[13px]">
        <thead className="bg-slate-50/70"><tr><Th>Vehicle</Th><Th>Type</Th><Th>Status</Th><Th>Scheduled</Th><Th className="hidden md:table-cell">Cost</Th><Th className="hidden lg:table-cell">Notes</Th>{canEdit && <Th />}</tr></thead>
        <tbody className="divide-y divide-slate-100">
          {q.data.map((r: any) => {
            const overdue = r.status === "scheduled" && new Date(r.scheduled_date) < new Date(new Date().toDateString());
            return (
              <tr key={r.id}>
                <Td><p className="font-mono text-[12px] font-semibold">{r.plate}</p><p className="text-xs text-slate-500">{r.model}</p></Td>
                <Td className="capitalize">{r.type}</Td>
                <Td><StatusBadge status={r.status} />{overdue && <span className="ml-1.5 text-[11px] font-semibold text-rose-600">Overdue</span>}</Td>
                <Td className="num text-xs">{fmtDate(r.scheduled_date)}{r.completed_date && <p className="text-slate-400">done {fmtDate(r.completed_date)}</p>}</Td>
                <Td className="num hidden md:table-cell">{inr(r.cost)}</Td>
                <Td className="hidden max-w-[240px] truncate text-xs text-slate-500 lg:table-cell">{r.notes}</Td>
                {canEdit && (
                  <Td className="whitespace-nowrap text-right">
                    {r.status === "scheduled" && <Button size="sm" variant="ghost" onClick={() => m.mutate({ id: r.id, status: "in_progress" })}>Start</Button>}
                    {r.status !== "completed" && <Button size="sm" onClick={() => { setCompleting(r); setCost(r.cost ?? ""); }}>Complete</Button>}
                  </Td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      <Modal open={!!completing} onClose={() => setCompleting(null)} title="Complete maintenance" subtitle={completing && `${completing.plate} · ${completing.type}`}
        footer={<><Button onClick={() => setCompleting(null)}>Cancel</Button><Button variant="primary" loading={m.isPending} onClick={() => m.mutate({ id: completing.id, status: "completed", cost: cost === "" ? undefined : Number(cost) })}>Mark completed</Button></>}>
        <Field label="Final cost (₹)"><Input type="number" min="0" value={cost} onChange={(e) => setCost(e.target.value)} /></Field>
      </Modal>
    </div>
  );
}

function VehicleModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const refresh = useInvalidate();
  const warehouses = useQuery({ queryKey: ["warehouses"], queryFn: () => api<any[]>("/meta/warehouses") });
  const [f, setF] = useState({ plate: "", model: "", type: "van", capacityKg: "", homeWarehouseId: "" });
  const m = useMutation({
    mutationFn: () => api("/fleet/vehicles", { method: "POST", json: { plate: f.plate, model: f.model, type: f.type, capacityKg: Number(f.capacityKg), homeWarehouseId: f.homeWarehouseId ? Number(f.homeWarehouseId) : undefined } }),
    onSuccess: () => { toast("success", `Vehicle ${f.plate.toUpperCase()} added`); refresh(); onClose(); },
    onError: (e: Error) => toast("error", e.message),
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal open onClose={onClose} title="Add vehicle" footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={m.isPending} disabled={!f.plate || !f.model || !Number(f.capacityKg)} onClick={() => m.mutate()}>Add vehicle</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Plate number" hint="e.g. DL 01 AB 1234"><Input value={f.plate} onChange={set("plate")} /></Field>
        <Field label="Model"><Input value={f.model} onChange={set("model")} /></Field>
        <Field label="Type"><Select value={f.type} onChange={set("type")}><option value="bike">Bike</option><option value="van">Van</option><option value="truck">Truck</option></Select></Field>
        <Field label="Capacity (kg)"><Input type="number" min="1" value={f.capacityKg} onChange={set("capacityKg")} /></Field>
        <div className="sm:col-span-2"><Field label="Home hub"><Select value={f.homeWarehouseId} onChange={set("homeWarehouseId")}><option value="">None</option>{warehouses.data?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select></Field></div>
      </div>
    </Modal>
  );
}

function MaintenanceModal({ vehicles, onClose }: { vehicles: any[]; onClose: () => void }) {
  const toast = useToast();
  const refresh = useInvalidate();
  const [f, setF] = useState({ vehicleId: "", type: "service", scheduledDate: new Date().toISOString().slice(0, 10), cost: "", notes: "" });
  const m = useMutation({
    mutationFn: () => api("/fleet/maintenance", { method: "POST", json: { vehicleId: Number(f.vehicleId), type: f.type, scheduledDate: f.scheduledDate, cost: f.cost ? Number(f.cost) : undefined, notes: f.notes || undefined } }),
    onSuccess: () => { toast("success", "Maintenance scheduled"); refresh(); onClose(); },
    onError: (e: Error) => toast("error", e.message),
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal open onClose={onClose} title="Schedule maintenance" footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={m.isPending} disabled={!f.vehicleId} onClick={() => m.mutate()}>Schedule</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><Field label="Vehicle"><Select value={f.vehicleId} onChange={set("vehicleId")}><option value="">Select…</option>{vehicles.map((v) => <option key={v.id} value={v.id}>{v.plate} · {v.model} ({statusLabel(v.status)})</option>)}</Select></Field></div>
        <Field label="Type"><Select value={f.type} onChange={set("type")}>{["service", "repair", "inspection", "tyres", "insurance"].map((t) => <option key={t} value={t} className="capitalize">{t}</option>)}</Select></Field>
        <Field label="Date"><Input type="date" value={f.scheduledDate} onChange={set("scheduledDate")} /></Field>
        <Field label="Estimated cost (₹)"><Input type="number" min="0" value={f.cost} onChange={set("cost")} /></Field>
        <div className="sm:col-span-2"><Field label="Notes"><Textarea rows={2} value={f.notes} onChange={set("notes")} /></Field></div>
      </div>
    </Modal>
  );
}
