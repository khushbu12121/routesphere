"use client";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Plus, Search } from "lucide-react";
import { api, apiList } from "@/lib/api";
import { isOps, useAuth } from "@/lib/auth";
import { fmtDateTime, kg, relative, statusLabel } from "@/lib/format";
import { CreateShipmentModal } from "@/components/CreateShipmentModal";
import { ShipmentDrawer } from "@/components/ShipmentDrawer";
import { Button, Card, Empty, ErrorState, Input, PageHeader, PriorityBadge, Select, Spinner, StatusBadge, Td, Th } from "@/components/ui";

const STATUSES = ["created", "assigned", "picked_up", "in_transit", "out_for_delivery", "delayed", "delivered", "failed_delivery", "cancelled"];

export default function ShipmentsPage() {
  return <Suspense fallback={<Spinner />}><Shipments /></Suspense>;
}

function Shipments() {
  const { user } = useAuth();
  const params = useSearchParams();
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  const [status, setStatus] = useState(params.get("status") ?? "");
  const [priority, setPriority] = useState("");
  const [warehouseId, setWarehouseId] = useState(params.get("warehouseId") ?? "");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => { const t = setTimeout(() => { setDebounced(q); setPage(1); }, 300); return () => clearTimeout(t); }, [q]);

  const qs = new URLSearchParams({ page: String(page), pageSize: "15", ...(debounced && { q: debounced }), ...(status && { status }), ...(priority && { priority }), ...(warehouseId && { warehouseId }) });
  const { data, isLoading, isFetching, error, refetch } = useQuery({ queryKey: ["shipments", qs.toString()], queryFn: () => apiList<any[]>(`/shipments?${qs}`), placeholderData: keepPreviousData });
  const warehouses = useQuery({ queryKey: ["warehouses"], queryFn: () => api<any[]>("/meta/warehouses") });

  const resetPage = <T,>(fn: (v: T) => void) => (v: T) => { fn(v); setPage(1); };

  return (
    <>
      <PageHeader title="Shipments" subtitle="Search, filter and manage every order through its lifecycle."
        actions={isOps(user) && <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setCreating(true)}>New shipment</Button>} />

      <div className="mb-3 flex flex-wrap gap-1.5">
        {["", "created", "in_transit", "out_for_delivery", "delayed", "delivered"].map((s) => (
          <button key={s} onClick={() => resetPage(setStatus)(s)}
            className={`rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset transition ${status === s ? "bg-slate-900 text-white ring-slate-900" : "bg-white text-slate-600 ring-slate-200 hover:bg-slate-50"}`}>
            {s ? statusLabel(s) : "All"}
          </button>
        ))}
      </div>

      <Card>
        <div className="flex flex-col gap-2 border-b border-slate-100 p-3 md:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input className="pl-9" placeholder="Search tracking code, recipient, address or customer…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search shipments" />
          </div>
          <Select className="md:w-44" value={status} onChange={(e) => resetPage(setStatus)(e.target.value)} aria-label="Status filter">
            <option value="">All statuses</option>
            {STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
          </Select>
          <Select className="md:w-36" value={priority} onChange={(e) => resetPage(setPriority)(e.target.value)} aria-label="Priority filter">
            <option value="">Any priority</option><option value="standard">Standard</option><option value="express">Express</option><option value="critical">Critical</option>
          </Select>
          <Select className="md:w-48" value={warehouseId} onChange={(e) => resetPage(setWarehouseId)(e.target.value)} aria-label="Hub filter">
            <option value="">All hubs</option>
            {warehouses.data?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </Select>
        </div>

        {isLoading ? <Spinner /> : error ? <ErrorState error={error} onRetry={refetch} /> : data!.data.length === 0 ? (
          <Empty title="No shipments match these filters" hint="Try clearing the search or status filter." />
        ) : (
          <div className={`overflow-x-auto transition-opacity ${isFetching ? "opacity-60" : ""}`}>
            <table className="w-full text-[13px]">
              <thead className="bg-slate-50/70"><tr>
                <Th>Shipment</Th><Th>Status</Th><Th className="hidden md:table-cell">Destination</Th><Th className="hidden lg:table-cell">Driver · Vehicle</Th>
                <Th className="hidden sm:table-cell">Weight</Th><Th className="hidden xl:table-cell">Promised</Th><Th className="hidden xl:table-cell">ETA</Th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data!.data.map((s) => {
                  const late = s.eta && new Date(s.eta) > new Date(s.promised_by) && !["delivered", "cancelled"].includes(s.status);
                  return (
                    <tr key={s.id} className="cursor-pointer hover:bg-slate-50/80" onClick={() => setOpen(s.id)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && setOpen(s.id)}>
                      <Td>
                        <div className="flex items-center gap-2"><span className="font-mono text-[12px] font-semibold">{s.tracking_code}</span><PriorityBadge priority={s.priority} /></div>
                        <p className="text-xs text-slate-500">{s.customer_name} · {relative(s.created_at)}</p>
                      </Td>
                      <Td><StatusBadge status={s.status} /></Td>
                      <Td className="hidden max-w-[260px] md:table-cell"><p className="truncate">{s.dest_address}</p><p className="text-xs text-slate-500">{s.recipient_name} · from {s.origin_code}</p></Td>
                      <Td className="hidden lg:table-cell">{s.driver_name ? <><p>{s.driver_name}</p><p className="text-xs text-slate-500">{s.vehicle_plate}</p></> : <span className="text-xs text-slate-400">Unassigned</span>}</Td>
                      <Td className="num hidden sm:table-cell">{kg(s.weight_kg)}</Td>
                      <Td className="num hidden text-xs xl:table-cell">{fmtDateTime(s.promised_by)}</Td>
                      <Td className={`num hidden text-xs xl:table-cell ${late ? "font-semibold text-amber-700" : ""}`}>{s.status === "delivered" ? "Delivered" : fmtDateTime(s.eta)}</Td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {data && data.meta.total > 0 && (
          <div className="flex items-center justify-between border-t border-slate-100 px-4 py-2.5 text-xs text-slate-500">
            <span>{(page - 1) * 15 + 1}–{Math.min(page * 15, data.meta.total)} of {data.meta.total}</span>
            <div className="flex gap-1">
              <Button size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} aria-label="Previous page"><ChevronLeft className="h-3.5 w-3.5" /></Button>
              <Button size="sm" disabled={page >= data.meta.totalPages} onClick={() => setPage((p) => p + 1)} aria-label="Next page"><ChevronRight className="h-3.5 w-3.5" /></Button>
            </div>
          </div>
        )}
      </Card>
      <ShipmentDrawer id={open} onClose={() => setOpen(null)} />
      {creating && <CreateShipmentModal open onClose={() => setCreating(false)} onCreated={(id) => setOpen(id)} />}
    </>
  );
}
