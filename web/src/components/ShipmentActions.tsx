"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Camera, PenLine } from "lucide-react";
import { api } from "@/lib/api";
import { kg, statusLabel } from "@/lib/format";
import { useToast } from "@/lib/toast";
import { Button, Field, Input, Modal, Select, Spinner, Textarea } from "./ui";

/** Invalidate every view that shows shipment state after a mutation. */
export function useRefreshShipments() {
  const qc = useQueryClient();
  return () => {
    for (const k of ["shipments", "shipment", "dashboard", "live", "tasks", "routes", "fleet-vehicles", "fleet-drivers", "notifications", "my-shipments", "performance", "maintenance"]) {
      qc.invalidateQueries({ queryKey: [k] });
    }
  };
}

export function AssignModal({ shipment, open, onClose }: { shipment: any; open: boolean; onClose: () => void }) {
  const toast = useToast();
  const refresh = useRefreshShipments();
  const drivers = useQuery({ queryKey: ["fleet-drivers"], queryFn: () => api<any[]>("/fleet/drivers"), enabled: open });
  const vehicles = useQuery({ queryKey: ["fleet-vehicles"], queryFn: () => api<any[]>("/fleet/vehicles"), enabled: open });
  const [driverId, setDriverId] = useState<string>(shipment?.driver_id ? String(shipment.driver_id) : "");
  const [vehicleId, setVehicleId] = useState<string>(shipment?.vehicle_id ? String(shipment.vehicle_id) : "");
  const m = useMutation({
    mutationFn: () => api(`/shipments/${shipment.id}/assign`, { method: "POST", json: { driverId: Number(driverId), vehicleId: Number(vehicleId), expectedVersion: shipment.version } }),
    onSuccess: () => { toast("success", `${shipment.tracking_code} assigned`); refresh(); onClose(); },
    onError: (e: Error) => toast("error", e.message),
  });
  const v = vehicles.data?.find((x) => String(x.id) === vehicleId);
  const free = v ? v.capacity_kg - v.load_kg : null;

  return (
    <Modal open={open} onClose={onClose} title={shipment?.driver_id ? "Reassign shipment" : "Assign driver & vehicle"} subtitle={`${shipment?.tracking_code} · ${kg(shipment?.weight_kg)}`}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!driverId || !vehicleId} loading={m.isPending} onClick={() => m.mutate()}>Confirm assignment</Button></>}>
      {drivers.isLoading || vehicles.isLoading ? <Spinner /> : (
        <div className="space-y-4">
          <Field label="Driver">
            <Select value={driverId} onChange={(e) => setDriverId(e.target.value)}>
              <option value="">Select a driver…</option>
              {drivers.data?.map((d) => (
                <option key={d.id} value={d.id} disabled={d.status === "off_duty"}>
                  {d.name} — {statusLabel(d.status)}{d.active_shipments ? ` · ${d.active_shipments} active` : ""}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Vehicle" hint="Vehicles in maintenance or inactive cannot be dispatched. Capacity is re-checked on the server.">
            <Select value={vehicleId} onChange={(e) => setVehicleId(e.target.value)}>
              <option value="">Select a vehicle…</option>
              {vehicles.data?.map((x) => (
                <option key={x.id} value={x.id} disabled={["maintenance", "inactive"].includes(x.status)}>
                  {x.plate} · {x.model} — {Math.round(x.capacity_kg - x.load_kg)} kg free{["maintenance", "inactive"].includes(x.status) ? ` (${x.status})` : ""}
                </option>
              ))}
            </Select>
          </Field>
          {v && (
            <div className={`rounded-lg px-3 py-2 text-xs ${free !== null && free < shipment.weight_kg ? "bg-rose-50 text-rose-700" : "bg-slate-50 text-slate-600"}`}>
              Load after assignment: <b>{kg(Number(v.load_kg) + Number(shipment.weight_kg))}</b> of {kg(v.capacity_kg)}
              {free !== null && free < shipment.weight_kg && " — exceeds capacity, the API will reject this."}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

export function StatusModal({ shipment, target, open, onClose }: { shipment: any; target: string | null; open: boolean; onClose: () => void }) {
  const toast = useToast();
  const refresh = useRefreshShipments();
  const [note, setNote] = useState("");
  const m = useMutation({
    mutationFn: () => api(`/shipments/${shipment.id}/status`, { method: "PATCH", json: { status: target, note: note || undefined } }),
    onSuccess: () => { toast("success", `Status → ${statusLabel(target!)}`); setNote(""); refresh(); onClose(); },
    onError: (e: Error) => toast("error", e.message),
  });
  return (
    <Modal open={open} onClose={onClose} title={`Mark as ${statusLabel(target ?? "")}`} subtitle={`${shipment?.tracking_code}: ${statusLabel(shipment?.status ?? "")} → ${statusLabel(target ?? "")}`}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant={target === "cancelled" || target === "failed_delivery" ? "danger" : "primary"} loading={m.isPending} onClick={() => m.mutate()}>Confirm</Button></>}>
      <Field label="Note (optional)" hint="Saved to the shipment timeline and audit log.">
        <Textarea rows={3} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)}
          placeholder={target === "failed_delivery" ? "e.g. Recipient not available" : target === "delayed" ? "e.g. Heavy traffic on NH-48" : ""} />
      </Field>
    </Modal>
  );
}

/** Generates a simple signature-style SVG as a demo "proof image" when no photo is uploaded. */
function demoSignature(name: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="140"><rect width="100%" height="100%" fill="#fff"/><path d="M20 95 C 60 40, 90 120, 130 70 S 190 40, 220 90 S 290 60, 340 75" fill="none" stroke="#1e3a8a" stroke-width="3" stroke-linecap="round"/><text x="20" y="128" font-family="Arial" font-size="13" fill="#64748b">Signed: ${name.replace(/[<&>]/g, "")} · ${new Date().toLocaleString("en-IN")}</text></svg>`;
  return `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;
}

export function ProofModal({ shipment, open, onClose }: { shipment: any; open: boolean; onClose: () => void }) {
  const toast = useToast();
  const refresh = useRefreshShipments();
  const [name, setName] = useState(shipment?.recipient_name ?? "");
  const [notes, setNotes] = useState("");
  const [at, setAt] = useState(() => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16));
  const [image, setImage] = useState<string | null>(null);
  const [err, setErr] = useState("");

  function onFile(f?: File) {
    if (!f) return;
    if (!f.type.startsWith("image/")) return setErr("Please choose an image file");
    if (f.size > 900_000) return setErr("Image must be under 900 KB");
    setErr("");
    const r = new FileReader();
    r.onload = () => setImage(String(r.result));
    r.readAsDataURL(f);
  }

  const m = useMutation({
    mutationFn: () => api(`/shipments/${shipment.id}/proof`, { method: "POST", json: { recipientName: name.trim(), notes: notes.trim() || undefined, deliveredAt: new Date(at).toISOString(), imageData: image ?? undefined } }),
    onSuccess: () => { toast("success", `${shipment.tracking_code} delivered — proof saved`); refresh(); onClose(); },
    onError: (e: Error) => toast("error", e.message),
  });

  return (
    <Modal open={open} onClose={onClose} title="Record proof of delivery" subtitle={`${shipment?.tracking_code} → ${shipment?.dest_address}`}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={name.trim().length < 2} loading={m.isPending} onClick={() => m.mutate()}>Mark delivered</Button></>}>
      <div className="space-y-4">
        <Field label="Received by" error={name && name.trim().length < 2 ? "Enter the recipient's name" : undefined}><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Delivered at"><Input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} /></Field>
        <Field label="Notes"><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Left with building security" /></Field>
        <div>
          <p className="mb-1 text-xs font-medium text-slate-600">Proof image</p>
          {image ? (
            <div className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={image} alt="Proof preview" className="max-h-40 rounded-lg border border-slate-200" />
              <button className="mt-1 text-xs text-rose-600 hover:underline" onClick={() => setImage(null)}>Remove</button>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-[13px] font-medium text-slate-700 shadow-sm hover:bg-slate-50">
                <Camera className="h-4 w-4" /> Upload photo
                <input type="file" accept="image/*" className="sr-only" onChange={(e) => onFile(e.target.files?.[0])} />
              </label>
              <Button icon={<PenLine className="h-4 w-4" />} onClick={() => setImage(demoSignature(name || "Recipient"))}>Use demo signature</Button>
            </div>
          )}
          {err && <p className="mt-1 text-xs text-rose-600">{err}</p>}
        </div>
      </div>
    </Modal>
  );
}

export function LabelModal({ shipmentId, open, onClose }: { shipmentId: number; open: boolean; onClose: () => void }) {
  const { data, isLoading, error } = useQuery({ queryKey: ["label", shipmentId], queryFn: () => api<any>(`/shipments/${shipmentId}/label`), enabled: open });
  return (
    <Modal open={open} onClose={onClose} title="Shipping label" subtitle="Generated by the mock label provider" footer={<><Button onClick={onClose}>Close</Button><Button variant="primary" onClick={() => window.print()}>Print</Button></>}>
      {isLoading ? <Spinner /> : error ? <p className="text-sm text-rose-600">{(error as Error).message}</p> : data && (
        <div className="rounded-lg border-2 border-dashed border-slate-300 p-4 font-mono text-[12px]">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2">
            <span className="text-base font-bold">ROUTESPHERE</span>
            <span className="rounded bg-slate-900 px-2 py-0.5 text-white">{data.priority.toUpperCase()}</span>
          </div>
          <div className="grid grid-cols-2 gap-3 py-3">
            <div><p className="text-slate-400">FROM</p><p>{data.from}</p></div>
            <div><p className="text-slate-400">TO</p><p>{data.recipient}</p><p>{data.to}</p></div>
            <div><p className="text-slate-400">WEIGHT</p><p>{data.weightKg} kg</p></div>
            <div><p className="text-slate-400">SORT CODE</p><p className="text-lg font-bold">{data.sortCode}</p></div>
          </div>
          <div className="flex h-14 items-end gap-[2px] border-t border-slate-200 pt-2" aria-hidden>
            {data.barcode.split("").flatMap((ch: string, i: number) => [ch.charCodeAt(0) % 3 + 1, (ch.charCodeAt(0) >> 2) % 2 + 1].map((w, j) => (
              <span key={`${i}-${j}`} className="h-full bg-slate-900" style={{ width: w }} />
            )))}
          </div>
          <p className="mt-1 text-center tracking-[0.3em]">{data.trackingCode}</p>
        </div>
      )}
    </Modal>
  );
}
