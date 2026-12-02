"use client";

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/api/v1";

export type Role = "admin" | "dispatcher" | "warehouse" | "driver" | "customer";
export interface User { id: number; name: string; email: string; role: Role; driverId: number | null }

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message); }
}

const KEY = "routesphere.session";
type Session = { accessToken: string; refreshToken: string; user: User };

export const session = {
  get(): Session | null {
    if (typeof window === "undefined") return null;
    try { return JSON.parse(localStorage.getItem(KEY) ?? "null"); } catch { return null; }
  },
  set(s: Session | null) {
    if (s) localStorage.setItem(KEY, JSON.stringify(s)); else localStorage.removeItem(KEY);
  },
};

let refreshing: Promise<boolean> | null = null;
async function tryRefresh(): Promise<boolean> {
  const s = session.get();
  if (!s) return false;
  refreshing ??= fetch(`${API_URL}/auth/refresh`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ refreshToken: s.refreshToken }) })
    .then(async (r) => { if (!r.ok) return false; session.set((await r.json()).data); return true; })
    .catch(() => false)
    .finally(() => { setTimeout(() => (refreshing = null), 0); });
  return refreshing;
}

/** Core request: attaches the bearer token, refreshes once on 401, throws ApiError with a readable message. */
async function request(path: string, init: RequestInit & { json?: unknown } = {}, retry = true): Promise<any> {
  const s = session.get();
  const headers: Record<string, string> = { ...(init.headers as Record<string, string>) };
  if (s) headers.authorization = `Bearer ${s.accessToken}`;
  if (init.json !== undefined) headers["content-type"] = "application/json";
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
  } catch {
    throw new ApiError(0, "NETWORK", "Cannot reach the RouteSphere API. Is the backend running on port 4000?");
  }
  if (res.status === 401 && retry && s && !path.startsWith("/auth/")) {
    if (await tryRefresh()) return request(path, init, false);
    session.set(null);
    if (typeof window !== "undefined") window.location.replace("/login"); // hard reset of client state after session expiry
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const details = body?.error?.details;
    const detailMsg = Array.isArray(details) && details[0]?.message
      ? ` — ${details.map((d: { path?: string; message: string }) => `${d.path ? d.path + ": " : ""}${d.message}`).join("; ")}` : "";
    throw new ApiError(res.status, body?.error?.code ?? "ERROR", (body?.error?.message ?? `Request failed (${res.status})`) + detailMsg, details);
  }
  return body;
}

/** Returns the unwrapped `data` payload. */
export async function api<T = any>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  return (await request(path, init)).data as T;
}

/** For paginated/list endpoints that also return `meta`. */
export async function apiList<T = any>(path: string): Promise<{ data: T; meta: any }> {
  return request(path);
}
