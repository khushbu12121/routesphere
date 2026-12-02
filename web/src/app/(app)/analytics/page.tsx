"use client";
import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, Cell, ComposedChart, Line, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Clock, Gauge, PackageCheck, Timer } from "lucide-react";
import { api } from "@/lib/api";
import { fmtDateTime, statusLabel } from "@/lib/format";
import { Card, CardHeader, Empty, ErrorState, Kpi, PageHeader, Spinner, StatusBadge, Td, Th } from "@/components/ui";

const STATUS_COLORS: Record<string, string> = { delivered: "#10b981", in_transit: "#2563eb", out_for_delivery: "#7c3aed", delayed: "#f59e0b", failed_delivery: "#f43f5e", cancelled: "#a1a1aa", created: "#94a3b8", assigned: "#6366f1", picked_up: "#0ea5e9", available: "#10b981", in_use: "#2563eb", maintenance: "#f59e0b", inactive: "#a1a1aa" };
const tip = { contentStyle: { borderRadius: 8, border: "1px solid #e2e8f0", fontSize: 12 } };
const axis = { tick: { fontSize: 11, fill: "#94a3b8" }, tickLine: false, axisLine: false };

export default function AnalyticsPage() {
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["performance"], queryFn: () => api<any>("/analytics/performance") });
  // 7-day rolling on-time rate: smoother and more honest than a per-day % on small daily volumes.
  const daily = (data?.daily ?? []).map((d: any, i: number, arr: any[]) => {
    const win = arr.slice(Math.max(0, i - 6), i + 1);
    const del = win.reduce((a, x) => a + x.delivered, 0);
    return { ...d, late: d.delivered - d.on_time, rolling: del ? Math.round((1000 * win.reduce((a, x) => a + x.on_time, 0)) / del) / 10 : null };
  });
  const report = useQuery({ queryKey: ["fleet-report"], queryFn: () => api<any>("/analytics/fleet-report"), retry: 0 });

  return (
    <>
      <PageHeader title="Analytics" subtitle="Delivery performance and fleet utilization — computed live from the database." />
      {isLoading ? <Spinner /> : error ? <ErrorState error={error} onRetry={refetch} /> : (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label="On-time rate · 30d" value={`${data.summary.onTimeRate30d}%`} icon={<Clock className="h-4 w-4" />} tone="violet" />
            <Kpi label="Delivered · 30d" value={data.summary.delivered30d} icon={<PackageCheck className="h-4 w-4" />} tone="emerald" />
            <Kpi label="Avg. order → delivery" value={`${data.summary.avgDeliveryHours} h`} icon={<Timer className="h-4 w-4" />} tone="blue" />
            <Kpi label="Fleet in use now" value={`${data.summary.fleetUtilization}%`} icon={<Gauge className="h-4 w-4" />} />
          </div>

          <div className="grid gap-5 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader title="Delivery performance" subtitle="On-time vs late deliveries per day, with 7-day rolling on-time rate · last 30 days" />
              <div className="h-[280px] px-2 py-3">
                <ResponsiveContainer>
                  <ComposedChart data={daily} margin={{ left: -18, right: 0, top: 8 }}>
                    <CartesianGrid stroke="#eef2f7" vertical={false} />
                    <XAxis dataKey="day" {...axis} />
                    <YAxis yAxisId="l" allowDecimals={false} {...axis} />
                    <YAxis yAxisId="r" orientation="right" domain={[0, 100]} unit="%" {...axis} />
                    <Tooltip {...tip} />
                    <Bar yAxisId="l" dataKey="on_time" name="On time" stackId="a" fill="#2563eb" radius={[0, 0, 0, 0]} />
                    <Bar yAxisId="l" dataKey="late" name="Late" stackId="a" fill="#fbbf24" radius={[3, 3, 0, 0]} />
                    <Line yAxisId="r" type="monotone" dataKey="rolling" name="On-time % (7-day)" stroke="#0f172a" strokeWidth={1.5} dot={false} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card>
              <CardHeader title="Shipment status breakdown" />
              <div className="flex h-[280px] items-center">
                <ResponsiveContainer width="55%">
                  <PieChart>
                    <Pie data={data.statusBreakdown} dataKey="n" nameKey="status" innerRadius={52} outerRadius={86} paddingAngle={2} stroke="none">
                      {data.statusBreakdown.map((s: any) => <Cell key={s.status} fill={STATUS_COLORS[s.status]} />)}
                    </Pie>
                    <Tooltip {...tip} formatter={(v, n) => [v, statusLabel(String(n))]} />
                  </PieChart>
                </ResponsiveContainer>
                <ul className="flex-1 space-y-1.5 pr-4 text-xs">
                  {data.statusBreakdown.map((s: any) => (
                    <li key={s.status} className="flex items-center gap-2"><span className="h-2 w-2 rounded-full" style={{ background: STATUS_COLORS[s.status] }} /><span className="flex-1 text-slate-600">{statusLabel(s.status)}</span><span className="num font-medium">{s.n}</span></li>
                  ))}
                </ul>
              </div>
            </Card>
          </div>

          <div className="grid gap-5 xl:grid-cols-2">
            <Card>
              <CardHeader title="Fleet utilization" subtitle="Current load as % of capacity, per vehicle" />
              <div className="h-[300px] px-2 py-3">
                <ResponsiveContainer>
                  <BarChart data={data.utilization} layout="vertical" margin={{ left: 8, right: 16 }}>
                    <CartesianGrid stroke="#eef2f7" horizontal={false} />
                    <XAxis type="number" domain={[0, 100]} unit="%" {...axis} />
                    <YAxis type="category" dataKey="plate" width={96} tickLine={false} axisLine={false} interval={0}
                      tick={(p: any) => <text x={p.x} y={p.y} dy={4} textAnchor="end" fontSize={10} fill="#64748b" fontFamily="ui-monospace, monospace">{p.payload.value}</text>} />
                    <Tooltip {...tip} formatter={(v) => [`${v}%`, "Utilization"]} />
                    <Bar dataKey="utilization_pct" radius={[0, 4, 4, 0]} barSize={14}>
                      {data.utilization.map((u: any) => <Cell key={u.plate} fill={STATUS_COLORS[u.status] ?? "#2563eb"} />)}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="flex flex-wrap gap-3 border-t border-slate-100 px-4 py-2 text-xs text-slate-500">
                {data.fleetStatus.map((f: any) => <span key={f.status} className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: STATUS_COLORS[f.status] }} />{statusLabel(f.status)}: <b className="text-slate-700">{f.n}</b></span>)}
              </div>
            </Card>
            <Card>
              <CardHeader title="Driver performance" subtitle="All-time deliveries, on-time and failed" />
              <div className="h-[300px] px-2 py-3">
                <ResponsiveContainer>
                  <BarChart data={data.drivers} margin={{ left: -18, right: 8 }}>
                    <CartesianGrid stroke="#eef2f7" vertical={false} />
                    <XAxis dataKey="name" {...axis} tickFormatter={(n: string) => n.split(" ")[0]} />
                    <YAxis allowDecimals={false} {...axis} />
                    <Tooltip {...tip} />
                    <Bar dataKey="on_time" name="On time" stackId="a" fill="#2563eb" />
                    <Bar dataKey={(d: any) => d.delivered - d.on_time} name="Late" stackId="a" fill="#fbbf24" />
                    <Bar dataKey="failed" name="Failed" stackId="a" fill="#f43f5e" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
          </div>

          <div className="grid gap-5 xl:grid-cols-2">
            <Card>
              <CardHeader title="Delayed & failed deliveries" subtitle="Open exceptions ranked by lateness" />
              {data.delayed.length === 0 ? <Empty title="No delayed shipments" /> : (
                <table className="w-full text-[13px]">
                  <thead className="bg-slate-50/70"><tr><Th>Shipment</Th><Th>Status</Th><Th className="hidden sm:table-cell">Promised</Th><Th className="text-right">Late by / action</Th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.delayed.map((d: any) => (
                      <tr key={d.id}>
                        <Td><p className="font-mono text-[12px] font-semibold">{d.tracking_code}</p><p className="max-w-[220px] truncate text-xs text-slate-500">{d.dest_address}</p></Td>
                        <Td><StatusBadge status={d.status} /></Td>
                        <Td className="num hidden text-xs sm:table-cell">{fmtDateTime(d.promised_by)}</Td>
                        <Td className="num text-right font-semibold text-amber-700">{d.status === "failed_delivery" ? <span className="text-xs font-medium text-rose-600">Needs re-attempt</span> : d.late_by_min > 90 ? `${Math.round(d.late_by_min / 60)} h` : `${d.late_by_min} min`}</Td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
            <Card>
              <CardHeader title="GPS movement · last 24h" subtitle="Per vehicle trip, aggregated by the Python tracking service" />
              {report.isLoading ? <Spinner /> : report.error ? <p className="p-4 text-sm text-slate-500">Python tracking service unavailable — {(report.error as Error).message}</p> : !report.data.vehicles.length ? <Empty title="No GPS events in the last 24 hours" /> : (
                <table className="w-full text-[13px]">
                  <thead className="bg-slate-50/70"><tr><Th>Vehicle · shipment</Th><Th className="text-right">Fixes</Th><Th className="text-right">Distance</Th><Th className="hidden text-right sm:table-cell">Avg speed</Th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {report.data.vehicles.slice(0, 8).map((v: any) => (
                      <tr key={v.vehicle_id}>
                        <Td className="font-mono text-xs">{v.vehicle_id}</Td>
                        <Td className="num text-right">{v.events}</Td>
                        <Td className="num text-right">{v.distance_km} km</Td>
                        <Td className="num hidden text-right sm:table-cell">{v.avg_speed_kmh} km/h</Td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
