"use client";
import clsx from "clsx";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BarChart3, Bell, ClipboardList, LayoutDashboard, LogOut, Map, Menu, Package, PackageSearch, Truck } from "lucide-react";
import { api, apiList, type Role } from "@/lib/api";
import { homeFor, useAuth } from "@/lib/auth";
import { relative } from "@/lib/format";
import { Spinner } from "./ui";

const NAV: { href: string; label: string; icon: typeof Package; roles: Role[] }[] = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard, roles: ["admin", "dispatcher", "warehouse"] },
  { href: "/shipments", label: "Shipments", icon: Package, roles: ["admin", "dispatcher", "warehouse"] },
  { href: "/tracking", label: "Live Dispatch", icon: Map, roles: ["admin", "dispatcher", "warehouse"] },
  { href: "/fleet", label: "Fleet & Drivers", icon: Truck, roles: ["admin", "dispatcher", "warehouse"] },
  { href: "/analytics", label: "Analytics", icon: BarChart3, roles: ["admin", "dispatcher", "warehouse"] },
  { href: "/tasks", label: "My Tasks", icon: ClipboardList, roles: ["driver"] },
  { href: "/track", label: "My Shipments", icon: PackageSearch, roles: ["customer"] },
];

const ROLE_LABEL: Record<Role, string> = { admin: "Fleet Admin", dispatcher: "Dispatcher", warehouse: "Warehouse Operator", driver: "Driver", customer: "Customer" };

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, ready, logout } = useAuth();
  const router = useRouter();
  const path = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    if (!ready) return;
    if (!user) { router.replace("/login"); return; }
    // Route guard (UX only — the API enforces permissions independently).
    const allowed = NAV.find((n) => n.href === path || (n.href !== "/" && path.startsWith(n.href)));
    if (allowed && !allowed.roles.includes(user.role)) router.replace(homeFor(user));
  }, [ready, user, path, router]);

  if (!ready || !user) return <div className="grid min-h-screen place-items-center"><Spinner /></div>;
  const items = NAV.filter((n) => n.roles.includes(user.role));

  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center gap-2 px-5">
        <Logo />
        <span className="text-[15px] font-semibold tracking-tight text-white">RouteSphere</span>
      </div>
      <nav className="mt-2 flex-1 space-y-0.5 px-3">
        <p className="px-2 pb-1.5 pt-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500">Operations</p>
        {items.map((n) => {
          const active = n.href === "/" ? path === "/" : path.startsWith(n.href);
          return (
            <Link key={n.href} href={n.href} onClick={() => setMobileOpen(false)}
              className={clsx("flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition",
                active ? "bg-white/10 text-white" : "text-slate-400 hover:bg-white/5 hover:text-slate-200")}>
              <n.icon className={clsx("h-4 w-4", active ? "text-blue-400" : "")} />
              {n.label}
            </Link>
          );
        })}
      </nav>
      <div className="m-3 rounded-xl bg-white/5 p-3">
        <div className="flex items-center gap-2.5">
          <div className="grid h-8 w-8 place-items-center rounded-full bg-blue-500/20 text-xs font-semibold text-blue-300">
            {user.name.split(" ").map((p) => p[0]).slice(0, 2).join("")}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-medium text-white">{user.name}</p>
            <p className="text-[11px] text-slate-400">{ROLE_LABEL[user.role]}</p>
          </div>
          <button onClick={async () => { await logout(); router.replace("/login"); }} className="rounded-md p-1.5 text-slate-400 hover:bg-white/10 hover:text-white" aria-label="Sign out" title="Sign out">
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-60 bg-[#0b1424] lg:block">{sidebar}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 lg:hidden" onClick={() => setMobileOpen(false)}>
          <aside className="h-full w-64 bg-[#0b1424]" onClick={(e) => e.stopPropagation()}>{sidebar}</aside>
        </div>
      )}
      <div className="lg:pl-60">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-slate-200/80 bg-white/85 px-4 backdrop-blur sm:px-6">
          <button className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open menu"><Menu className="h-5 w-5" /></button>
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <span className="hidden h-2 w-2 rounded-full bg-emerald-500 sm:inline-block" />
            <span className="hidden sm:inline">Delhi NCR region · Demo environment</span>
          </div>
          <div className="ml-auto flex items-center gap-2"><NotificationBell /></div>
        </header>
        <main className="mx-auto max-w-[1440px] p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
}

export function Logo({ className = "h-7 w-7" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <rect width="32" height="32" rx="8" fill="#2563eb" />
      <circle cx="16" cy="16" r="8.5" fill="none" stroke="#fff" strokeOpacity=".35" strokeWidth="1.5" />
      <path d="M9 20c3-7 11-1 14-8" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" />
      <circle cx="9" cy="20" r="2.2" fill="#fff" />
      <circle cx="23" cy="12" r="2.2" fill="#93c5fd" />
    </svg>
  );
}

function NotificationBell() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ["notifications"], queryFn: () => apiList<any[]>("/notifications"), refetchInterval: 20_000 });
  const readAll = useMutation({ mutationFn: () => api("/notifications/read-all", { method: "POST" }), onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] }) });
  const readOne = useMutation({ mutationFn: (id: number) => api(`/notifications/${id}/read`, { method: "POST" }), onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] }) });

  useEffect(() => {
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);
  const unread = data?.meta?.unread ?? 0;

  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)} className="relative rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label={`Notifications (${unread} unread)`}>
        <Bell className="h-[18px] w-[18px]" />
        {unread > 0 && <span className="absolute right-1 top-1 grid h-4 min-w-4 place-items-center rounded-full bg-rose-500 px-1 text-[10px] font-semibold text-white">{unread > 9 ? "9+" : unread}</span>}
      </button>
      {open && (
        <div className="animate-fade-up absolute right-0 mt-2 w-[min(380px,calc(100vw-2rem))] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5">
            <p className="text-[13px] font-semibold">Notifications</p>
            <button onClick={() => readAll.mutate()} className="text-xs font-medium text-brand-600 hover:underline disabled:opacity-40" disabled={!unread}>Mark all read</button>
          </div>
          <div className="max-h-[420px] overflow-y-auto">
            {isLoading ? <Spinner /> : !data?.data.length ? <p className="p-6 text-center text-sm text-slate-500">You&apos;re all caught up.</p> : data.data.map((n) => (
              <button key={n.id} onClick={() => !n.read_at && readOne.mutate(n.id)}
                className={clsx("flex w-full gap-3 border-b border-slate-50 px-4 py-2.5 text-left hover:bg-slate-50", !n.read_at && "bg-blue-50/40")}>
                <span className={clsx("mt-1.5 h-2 w-2 shrink-0 rounded-full", n.read_at ? "bg-transparent" : "bg-brand-600")} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-medium text-slate-800">{n.title}</span>
                  <span className="block text-xs text-slate-500">{n.message}</span>
                  <span className="mt-0.5 flex gap-2 text-[11px] text-slate-400">
                    {relative(n.created_at)}
                    {n.channel_status === "failed" && <span className="text-rose-500">· external delivery failed</span>}
                    {n.channel_status === "sent" && <span>· sent via mock provider</span>}
                  </span>
                </span>
              </button>
            ))}
          </div>
          <div className="border-t border-slate-100 px-4 py-2 text-[11px] text-slate-400">External email/SMS delivery is a mock provider with retries.</div>
        </div>
      )}
    </div>
  );
}
