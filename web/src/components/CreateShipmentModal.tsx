"use client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { MapPin } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useToast } from "@/lib/toast";
import { useRefreshShipments } from "./ShipmentActions";
import { Button, Field, Input, Modal, Select } from "./ui";

const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

export function CreateShipmentModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated?: (id: number) => void }) {
  const { user } = useAuth();
  const toast = useToast();
  const refresh = useRefreshShipments();
  const isCustomer = user?.role === "customer";
  const warehouses = useQuery({ queryKey: ["warehouses"], queryFn: () => api<any[]>("/meta/warehouses"), enabled: open });
  const customers = useQuery({ queryKey: ["customers"], queryFn: () => api<any[]>("/meta/customers"), enabled: open && !isCustomer });

  const [f, setF] = useState(() => ({ customerId: "", originWarehouseId: "", recipientName: "", recipientPhone: "", weightKg: "", priority: "standard", promisedBy: localInput(new Date(Date.now() + 6 * 3600_000)) }));
  const [q, setQ] = useState("");
  const [dest, setDest] = useState<{ name: string; lat: number; lng: number } | null>(null);
  const [houseNo, setHouseNo] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const geo = useQuery({ queryKey: ["geocode", q], queryFn: () => api<any[]>(`/meta/geocode?q=${encodeURIComponent(q)}`), enabled: open && q.length >= 2 && !dest });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

  function validate() {
    const e: Record<string, string> = {};
    if (!isCustomer && !f.customerId) e.customerId = "Choose a customer";
    if (!f.originWarehouseId) e.originWarehouseId = "Choose an origin hub";
    if (!dest) e.dest = "Search and pick a destination locality";
    if (f.recipientName.trim().length < 2) e.recipientName = "Recipient name is required";
    if (f.recipientPhone && !/^[+\d][\d\s-]{6,18}$/.test(f.recipientPhone)) e.recipientPhone = "Invalid phone number";
    const w = Number(f.weightKg);
    if (!w || w <= 0 || w > 20000) e.weightKg = "Weight must be between 0 and 20,000 kg";
    if (new Date(f.promisedBy).getTime() <= Date.now()) e.promisedBy = "Must be in the future";
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  const m = useMutation({
    mutationFn: () => api<any>("/shipments", {
      method: "POST",
      json: {
        customerId: isCustomer ? undefined : Number(f.customerId), originWarehouseId: Number(f.originWarehouseId),
        destAddress: `${houseNo ? houseNo.trim() + ", " : ""}${dest!.name}`, destLat: dest!.lat, destLng: dest!.lng,
        recipientName: f.recipientName.trim(), recipientPhone: f.recipientPhone.trim() || undefined, weightKg: Number(f.weightKg),
        priority: f.priority, promisedBy: new Date(f.promisedBy).toISOString(),
      },
    }),
    onSuccess: (s) => { toast("success", `Shipment ${s.tracking_code} created`); refresh(); onClose(); onCreated?.(s.id); },
    onError: (e: Error) => toast("error", e.message),
  });

  return (
    <Modal open={open} onClose={onClose} wide title="Create shipment" subtitle="Destination lookup uses a mock geocoder (Delhi NCR gazetteer)."
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={m.isPending} onClick={() => validate() && m.mutate()}>Create shipment</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        {!isCustomer && (
          <Field label="Customer" error={errors.customerId}>
            <Select value={f.customerId} onChange={set("customerId")}>
              <option value="">Select…</option>
              {customers.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
        )}
        <Field label="Origin hub" error={errors.originWarehouseId}>
          <Select value={f.originWarehouseId} onChange={set("originWarehouseId")}>
            <option value="">Select…</option>
            {warehouses.data?.map((w) => <option key={w.id} value={w.id}>{w.name} ({w.code})</option>)}
          </Select>
        </Field>
        <div className="sm:col-span-2">
          <Field label="Destination locality" error={errors.dest}>
            {dest ? (
              <div className="flex items-center justify-between rounded-lg border border-brand-500 bg-brand-50 px-3 py-2 text-[13px]">
                <span className="flex items-center gap-2"><MapPin className="h-4 w-4 text-brand-600" />{dest.name}<span className="font-mono text-xs text-slate-500">{dest.lat.toFixed(4)}, {dest.lng.toFixed(4)}</span></span>
                <button className="text-xs font-medium text-brand-700 hover:underline" onClick={() => { setDest(null); setQ(""); }}>Change</button>
              </div>
            ) : (
              <div className="relative">
                <Input placeholder="Type e.g. Saket, Noida, Cyber City…" value={q} onChange={(e) => setQ(e.target.value)} />
                {q.length >= 2 && (
                  <div className="absolute z-10 mt-1 w-full overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">
                    {geo.isLoading ? <p className="px-3 py-2 text-xs text-slate-400">Searching…</p> : !geo.data?.length ? <p className="px-3 py-2 text-xs text-slate-500">No matching locality in the demo gazetteer.</p> :
                      geo.data.map((g) => <button key={g.name} onClick={() => setDest(g)} className="block w-full px-3 py-2 text-left text-[13px] hover:bg-slate-50">{g.name}</button>)}
                  </div>
                )}
              </div>
            )}
          </Field>
        </div>
        <Field label="Building / street (optional)"><Input value={houseNo} onChange={(e) => setHouseNo(e.target.value)} placeholder="e.g. B-42, 2nd floor" /></Field>
        <Field label="Recipient name" error={errors.recipientName}><Input value={f.recipientName} onChange={set("recipientName")} /></Field>
        <Field label="Recipient phone" error={errors.recipientPhone}><Input value={f.recipientPhone} onChange={set("recipientPhone")} placeholder="+91 98xxxxxxx" /></Field>
        <Field label="Weight (kg)" error={errors.weightKg}><Input type="number" min="0" step="0.1" value={f.weightKg} onChange={set("weightKg")} /></Field>
        <Field label="Priority">
          <Select value={f.priority} onChange={set("priority")}><option value="standard">Standard</option><option value="express">Express</option><option value="critical">Critical</option></Select>
        </Field>
        <Field label="Promised delivery by" error={errors.promisedBy}><Input type="datetime-local" value={f.promisedBy} onChange={set("promisedBy")} /></Field>
      </div>
    </Modal>
  );
}
