"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AlertTriangle, ArrowRight, BellRing, CheckCircle2, Clock, Gauge, PackageCheck, Plus, Truck, Warehouse, Wrench } from "lucide-react";
import { api } from "@/lib/api";
import { homeFor, isOps, useAuth } from "@/lib/auth";
import { fmtDateTime, kg, relative, STATUS_META, statusLabel } from "@/lib/format";
import { CreateShipmentModal } from "@/components/CreateShipmentModal";
import { ShipmentDrawer } from "@/components/ShipmentDrawer";
import { Button, Card, CardHeader, Empty, ErrorState, Kpi, PageHeader, Spinner, StatusBadge } from "@/components/ui";

export default function DashboardPage() {
  const { user } = useAuth();
  const router = useRouter();
  const [open, setOpen] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const staff = user && ["admin", "dispatcher", "warehouse"].includes(user.role);
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["dashboard"], queryFn: () => api<any>("/analytics/dashboard"), enabled: !!staff, refetchInterval: 30_000 });

  useEffect(() => { if (user && !staff) router.replace(homeFor(user)); }, [user, staff, router]);
  if (!staff) return <Spinner />;

  const k = data?.kpis;
  return (
    <>
      <PageHeader
        title={`Good ${new Date().getHours() < 12 ? "morning" : new Date().getHours() < 17 ? "afternoon" : "evening"}, ${user!.name.split(" ")[0]}`}
        subtitle="Live overview of shipments, fleet and exceptions across your hubs."
        actions={<>
          <Link href="/tracking"><Button icon={<Truck className="h-4 w-4" />}>Open dispatch board</Button></Link>
          {isOps(user) && <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setCreating(true)}>New shipment</Button>}
        </>}
      />
      {isLoading ? <Spinner /> : error ? <ErrorState error={error} onRetry={refetch} /> : (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
            <Kpi label="Active deliveries" value={k.activeDeliveries} sub={`${k.awaitingDispatch} awaiting dispatch`} icon={<Truck className="h-4 w-4" />} tone="blue" />
            <Kpi label="Delayed" value={k.delayed} sub="Need attention" icon={<AlertTriangle className="h-4 w-4" />} tone={k.delayed ? "amber" : "slate"} />
            <Kpi label="Delivered (all time)" value={k.delivered} sub={`of ${k.totalShipments} shipments`} icon={<PackageCheck className="h-4 w-4" />} tone="emerald" />
            <Kpi label="On-time rate" value={`${k.onTimeRate}%`} sub="Delivered before promise" icon={<Clock className="h-4 w-4" />} tone="violet" />
            <Kpi label="Delivery success" value={`${k.successRate}%`} sub="Delivered vs failed" icon={<CheckCircle2 className="h-4 w-4" />} tone="emerald" />
            <Kpi label="Available vehicles" value={`${k.availableVehicles}/${k.totalVehicles}`} sub="Ready for dispatch" icon={<Gauge className="h-4 w-4" />} />
          </div>

          <div className="grid gap-5 xl:grid-cols-3">
            <Card className="flex flex-col xl:col-span-2">
              <CardHeader title="Shipment activity" subtitle="Created vs delivered · last 14 days" />
              <div className="min-h-[260px] flex-1 px-2 py-3">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={data.activity} margin={{ left: -18, right: 12, top: 8 }}>
                    <defs>
                      <linearGradient id="cr" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#2563eb" stopOpacity={0.22} /><stop offset="1" stopColor="#2563eb" stopOpacity={0} /></linearGradient>
                      <linearGradient id="dl" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#10b981" stopOpacity={0.2} /><stop offset="1" stopColor="#10b981" stopOpacity={0} /></linearGradient>
                    </defs>
                    <CartesianGrid stroke="#eef2f7" vertical={false} />
                    <XAxis dataKey="day" tick={{ fontSize: 11, fill: "#94a3b8" }} tickLine={false} axisLine={false} interval={1} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#94a3b8" }} tickLine={false} axisLine={false} />
                    <Tooltip contentStyle={{ borderRadius: 8, border: "1px solid #e2e8f0", fontSize: 12 }} />
                    <Area type="monotone" dataKey="created" name="Created" stroke="#2563eb" strokeWidth={2} fill="url(#cr)" />
                    <Area type="monotone" dataKey="delivered" name="Delivered" stroke="#10b981" strokeWidth={2} fill="url(#dl)" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <Card>
              <CardHeader title="Alerts" subtitle="Exceptions that need action" icon={<BellRing className="h-4 w-4" />} />
              <div className="divide-y divide-slate-100">
                {data.alerts.length === 0 ? <Empty title="No open alerts" hint="Everything is running on time." /> : data.alerts.slice(0, 7).map((a: any, i: number) => (
                  <button key={i} onClick={() => (a.kind === "delayed" || a.kind === "failed") && setOpen(a.ref_id)}
                    className="flex w-full items-start gap-3 px-4 py-2.5 text-left hover:bg-slate-50">
                    <span className={`mt-0.5 rounded-md p-1.5 ${a.kind === "maintenance" ? "bg-slate-100 text-slate-600" : a.kind === "delayed" ? "bg-amber-50 text-amber-600" : "bg-rose-50 text-rose-600"}`}>
                      {a.kind === "maintenance" ? <Wrench className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium text-slate-800">{a.title}</span>
                      <span className="block text-xs text-slate-500 first-letter:uppercase">{a.detail}</span>
                    </span>
                  </button>
                ))}
              </div>
            </Card>
          </div>

          <div className="grid gap-5 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader title="Recent shipments" subtitle="Latest updates across all hubs"
                action={<Link href="/shipments" className="flex items-center gap-1 text-xs font-medium text-brand-600 hover:underline">View all <ArrowRight className="h-3 w-3" /></Link>} />
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]">
                  <tbody className="divide-y divide-slate-100">
                    {data.recent.map((s: any) => (
                      <tr key={s.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setOpen(s.id)}>
                        <td className="px-4 py-2.5"><span className="font-mono text-[12px] font-semibold">{s.tracking_code}</span><p className="text-xs text-slate-500">{s.customer_name}</p></td>
                        <td className="hidden max-w-[220px] truncate px-4 py-2.5 text-slate-600 md:table-cell">{s.dest_address}</td>
                        <td className="hidden px-4 py-2.5 text-slate-600 sm:table-cell">{s.driver_name ?? <span className="text-slate-400">Unassigned</span>}</td>
                        <td className="px-4 py-2.5"><StatusBadge status={s.status} /></td>
                        <td className="num hidden px-4 py-2.5 text-right text-xs text-slate-500 lg:table-cell">{fmtDateTime(s.promised_by)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>

            <div className="space-y-5">
              <Card>
                <CardHeader title="Warehouse queue" subtitle="Outbound work waiting at each hub" icon={<Warehouse className="h-4 w-4" />} />
                <div className="divide-y divide-slate-100">
                  {data.warehouseQueue.map((w: any) => (
                    <Link key={w.id} href={`/shipments?warehouseId=${w.id}`} className="flex items-center justify-between px-4 py-2.5 hover:bg-slate-50">
                      <div><p className="text-[13px] font-medium">{w.name}</p><p className="text-xs text-slate-500">{w.code} · {kg(w.pending_kg)} pending</p></div>
                      <div className="flex gap-3 text-right">
                        <div><p className="num text-[15px] font-semibold">{w.awaiting_assignment}</p><p className="text-[10px] uppercase text-slate-400">To assign</p></div>
                        <div><p className="num text-[15px] font-semibold">{w.awaiting_pickup}</p><p className="text-[10px] uppercase text-slate-400">To pick up</p></div>
                      </div>
                    </Link>
                  ))}
                </div>
              </Card>
              <Card>
                <CardHeader title="Status breakdown" />
                <div className="space-y-2 p-4">
                  {data.statusBreakdown.sort((a: any, b: any) => b.n - a.n).map((r: any) => (
                    <div key={r.status} className="flex items-center gap-2 text-xs">
                      <span className="w-28 shrink-0 text-slate-600">{statusLabel(r.status)}</span>
                      <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                        <div className={`h-full rounded-full ${STATUS_META[r.status]?.dot}`} style={{ width: `${(r.n / k.totalShipments) * 100}%` }} />
                      </div>
                      <span className="num w-7 text-right font-medium">{r.n}</span>
                    </div>
                  ))}
                </div>
              </Card>
            </div>
          </div>
          <p className="text-right text-[11px] text-slate-400">Updated {relative(new Date().toISOString())} · auto-refreshes every 30s</p>
        </div>
      )}
      <ShipmentDrawer id={open} onClose={() => setOpen(null)} />
      {creating && <CreateShipmentModal open onClose={() => setCreating(false)} onCreated={(id) => setOpen(id)} />}
    </>
  );
}
