"use client";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api, session, type User } from "./api";

type AuthCtx = { user: User | null; ready: boolean; login: (email: string, password: string) => Promise<User>; logout: () => Promise<void> };
const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    // Hydrate from localStorage after mount (avoids SSR mismatch).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setUser(session.get()?.user ?? null);
    setReady(true);
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const data = await api<{ accessToken: string; refreshToken: string; user: User }>("/auth/login", { method: "POST", json: { email, password } });
    session.set(data);
    setUser(data.user);
    return data.user;
  }, []);

  const logout = useCallback(async () => {
    const s = session.get();
    await api("/auth/logout", { method: "POST", json: { refreshToken: s?.refreshToken } }).catch(() => {});
    session.set(null);
    setUser(null);
  }, []);

  return <Ctx.Provider value={{ user, ready, login, logout }}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useAuth outside AuthProvider");
  return c;
}

export const isOps = (u: User | null) => !!u && ["admin", "dispatcher"].includes(u.role);
export const isStaff = (u: User | null) => !!u && ["admin", "dispatcher", "warehouse"].includes(u.role);
export const homeFor = (u: User) => (u.role === "driver" ? "/tasks" : u.role === "customer" ? "/track" : "/");
