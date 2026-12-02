"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowRight, MapPinned, Route, ShieldCheck } from "lucide-react";
import { Logo } from "@/components/AppShell";
import { Button, Field, Input } from "@/components/ui";
import { homeFor, useAuth } from "@/lib/auth";

const DEMO = [
  { role: "Dispatcher", email: "dispatcher@routesphere.dev", hint: "Dispatch, tracking, analytics" },
  { role: "Fleet admin", email: "admin@routesphere.dev", hint: "Everything + vehicle management" },
  { role: "Warehouse", email: "warehouse@routesphere.dev", hint: "Hub queue, pickups (read-mostly)" },
  { role: "Driver", email: "driver@routesphere.dev", hint: "Own tasks, status, proof" },
  { role: "Customer", email: "customer@routesphere.dev", hint: "Own shipments, live tracking" },
];

export default function LoginPage() {
  const { login, user, ready } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState("dispatcher@routesphere.dev");
  const [password, setPassword] = useState("Password123!");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => { if (ready && user) router.replace(homeFor(user)); }, [ready, user, router]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (!email.includes("@")) return setError("Enter a valid email address");
    setLoading(true);
    try {
      const u = await login(email.trim(), password);
      router.replace(homeFor(u));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.05fr_1fr]">
      <div className="relative hidden overflow-hidden bg-[#0b1424] p-12 text-white lg:flex lg:flex-col">
        <svg className="absolute inset-0 h-full w-full opacity-[0.18]" aria-hidden>
          <defs><pattern id="g" width="36" height="36" patternUnits="userSpaceOnUse"><path d="M36 0H0v36" fill="none" stroke="#60a5fa" strokeWidth=".5" /></pattern></defs>
          <rect width="100%" height="100%" fill="url(#g)" />
          <path d="M-20 520 C 180 420, 260 600, 420 470 S 640 300, 820 380" fill="none" stroke="#3b82f6" strokeWidth="2.5" strokeDasharray="6 8" />
          <path d="M60 180 C 220 260, 300 120, 470 220 S 700 160, 900 240" fill="none" stroke="#93c5fd" strokeWidth="1.5" />
        </svg>
        <div className="relative flex items-center gap-2.5"><Logo className="h-8 w-8" /><span className="text-lg font-semibold">RouteSphere</span></div>
        <div className="relative mt-auto max-w-md">
          <h1 className="text-[34px] font-semibold leading-tight tracking-tight">Every shipment, vehicle and driver — on one live board.</h1>
          <p className="mt-3 text-[15px] text-slate-300">Dispatch, route optimization, GPS tracking and proof of delivery for last-mile fleets.</p>
          <div className="mt-8 grid gap-3 text-sm text-slate-300">
            <p className="flex items-center gap-2.5"><Route className="h-4 w-4 text-blue-400" /> Capacity & time-window aware route sequencing</p>
            <p className="flex items-center gap-2.5"><MapPinned className="h-4 w-4 text-blue-400" /> Duplicate- and out-of-order-safe GPS tracking</p>
            <p className="flex items-center gap-2.5"><ShieldCheck className="h-4 w-4 text-blue-400" /> Role-based access enforced by the API</p>
          </div>
        </div>
      </div>

      <div className="flex items-center justify-center p-6">
        <div className="w-full max-w-[400px]">
          <div className="mb-8 flex items-center gap-2 lg:hidden"><Logo /><span className="text-lg font-semibold">RouteSphere</span></div>
          <h2 className="text-2xl font-semibold tracking-tight">Sign in</h2>
          <p className="mt-1 text-sm text-slate-500">Use a demo account below — password is pre-filled.</p>
          <form onSubmit={submit} className="mt-6 space-y-4" noValidate>
            <Field label="Email"><Input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
            <Field label="Password"><Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
            {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700" role="alert">{error}</p>}
            <Button variant="primary" className="w-full" loading={loading} type="submit">Sign in <ArrowRight className="h-4 w-4" /></Button>
          </form>
          <div className="mt-8">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Demo accounts · Password123!</p>
            <div className="grid gap-1.5">
              {DEMO.map((d) => (
                <button key={d.email} type="button" onClick={() => { setEmail(d.email); setPassword("Password123!"); }}
                  className={`flex items-center justify-between rounded-lg border px-3 py-2 text-left transition ${email === d.email ? "border-brand-500 bg-brand-50" : "border-slate-200 bg-white hover:border-slate-300"}`}>
                  <span><span className="block text-[13px] font-medium text-slate-800">{d.role}</span><span className="block text-xs text-slate-500">{d.hint}</span></span>
                  <span className="text-[11px] text-slate-400">{d.email.split("@")[0]}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
