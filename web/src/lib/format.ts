export const STATUS_META: Record<string, { label: string; cls: string; dot: string }> = {
  created: { label: "Created", cls: "bg-slate-100 text-slate-700 ring-slate-200", dot: "bg-slate-400" },
  assigned: { label: "Assigned", cls: "bg-indigo-50 text-indigo-700 ring-indigo-200", dot: "bg-indigo-500" },
  picked_up: { label: "Picked up", cls: "bg-sky-50 text-sky-700 ring-sky-200", dot: "bg-sky-500" },
  in_transit: { label: "In transit", cls: "bg-blue-50 text-blue-700 ring-blue-200", dot: "bg-blue-600" },
  out_for_delivery: { label: "Out for delivery", cls: "bg-violet-50 text-violet-700 ring-violet-200", dot: "bg-violet-500" },
  delivered: { label: "Delivered", cls: "bg-emerald-50 text-emerald-700 ring-emerald-200", dot: "bg-emerald-500" },
  delayed: { label: "Delayed", cls: "bg-amber-50 text-amber-800 ring-amber-200", dot: "bg-amber-500" },
  failed_delivery: { label: "Failed", cls: "bg-rose-50 text-rose-700 ring-rose-200", dot: "bg-rose-500" },
  cancelled: { label: "Cancelled", cls: "bg-zinc-100 text-zinc-500 ring-zinc-200", dot: "bg-zinc-400" },
  // fleet
  available: { label: "Available", cls: "bg-emerald-50 text-emerald-700 ring-emerald-200", dot: "bg-emerald-500" },
  in_use: { label: "In use", cls: "bg-blue-50 text-blue-700 ring-blue-200", dot: "bg-blue-600" },
  maintenance: { label: "Maintenance", cls: "bg-amber-50 text-amber-800 ring-amber-200", dot: "bg-amber-500" },
  inactive: { label: "Inactive", cls: "bg-zinc-100 text-zinc-500 ring-zinc-200", dot: "bg-zinc-400" },
  on_duty: { label: "On duty", cls: "bg-blue-50 text-blue-700 ring-blue-200", dot: "bg-blue-600" },
  off_duty: { label: "Off duty", cls: "bg-zinc-100 text-zinc-500 ring-zinc-200", dot: "bg-zinc-400" },
  scheduled: { label: "Scheduled", cls: "bg-slate-100 text-slate-700 ring-slate-200", dot: "bg-slate-400" },
  in_progress: { label: "In progress", cls: "bg-amber-50 text-amber-800 ring-amber-200", dot: "bg-amber-500" },
  completed: { label: "Completed", cls: "bg-emerald-50 text-emerald-700 ring-emerald-200", dot: "bg-emerald-500" },
};

export const STATUS_ORDER = ["created", "assigned", "picked_up", "in_transit", "out_for_delivery", "delivered"];
export const statusLabel = (s: string) => STATUS_META[s]?.label ?? s.replace(/_/g, " ");

const tz = "Asia/Kolkata";
export function fmtDateTime(v?: string | null) {
  if (!v) return "—";
  return new Date(v).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: tz });
}
export function fmtTime(v?: string | null) {
  if (!v) return "—";
  return new Date(v).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: tz });
}
export function fmtDate(v?: string | null) {
  if (!v) return "—";
  return new Date(v).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: tz });
}
export function relative(v?: string | null) {
  if (!v) return "—";
  const diff = (new Date(v).getTime() - Date.now()) / 60000;
  const abs = Math.abs(diff);
  const txt = abs < 1 ? "now" : abs < 60 ? `${Math.round(abs)} min` : abs < 1440 ? `${Math.round(abs / 60)} h` : `${Math.round(abs / 1440)} d`;
  if (txt === "now") return "just now";
  return diff < 0 ? `${txt} ago` : `in ${txt}`;
}
export const inr = (n: number | null | undefined) => (n == null ? "—" : `₹${Number(n).toLocaleString("en-IN")}`);
export const kg = (n: number | null | undefined) => (n == null ? "—" : `${Number(n).toLocaleString("en-IN")} kg`);
