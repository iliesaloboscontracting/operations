"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { Role } from "@/lib/roles";

export type { Role };
export interface Me {
  id: string;
  email: string;
  name: string;
  role: Role;
  directorAccess: boolean;
}

interface AuthCtx {
  user: Me | null;
  loading: boolean;
  canEdit: boolean; // Manager or Admin
  canEditBoard: boolean; // changes the live board: Manager, Admin or the coordinator (Ilies, 6 Dec 2026: "Yes, Alex, live board")
  isAdmin: boolean;
  timesheetsOnly: boolean; // review-only timesheets access - nothing else
  accountsOnly: boolean; // the invoices inbox (accounts) - nothing else
  isDirector: boolean; // sees the Directors overview (the API checks this too)
  directorOnly: boolean; // a directors-only login (Nick, Yoel) - the Directors pages and nothing else
  coordinatorOnly: boolean; // the project coordinator (Alex) - /coordinator and its pages only (lib/roles.ts)
  yardOnly: boolean; // the yard computer (4 Nov 2026) - /yard and the Tools pages only (lib/roles.ts YARD_PAGES)
  signOut: () => Promise<void>;
}

const Ctx = createContext<AuthCtx>({
  user: null,
  loading: true,
  canEdit: false,
  canEditBoard: false,
  isAdmin: false,
  timesheetsOnly: false,
  accountsOnly: false,
  isDirector: false,
  directorOnly: false,
  coordinatorOnly: false,
  yardOnly: false,
  signOut: async () => {},
});

export const useAuth = () => useContext(Ctx);

export default function AuthProvider({
  enabled,
  children,
}: {
  enabled: boolean; // false on the login / setup pages
  children: React.ReactNode;
}) {
  const [user, setUser] = useState<Me | null>(null);
  const [loading, setLoading] = useState(enabled);

  useEffect(() => {
    if (!enabled) return;
    fetch("/api/auth/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((u) => setUser(u))
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, [enabled]);

  const signOut = useCallback(async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    window.location.assign("/login");
  }, []);

  return (
    <Ctx.Provider
      value={{
        user,
        loading,
        canEdit: user?.role === "ADMIN" || user?.role === "MANAGER",
        canEditBoard: user?.role === "ADMIN" || user?.role === "MANAGER" || user?.role === "COORDINATOR",
        isAdmin: user?.role === "ADMIN",
        timesheetsOnly: user?.role === "TIMESHEETS",
        accountsOnly: user?.role === "ACCOUNTS",
        isDirector: !!user?.directorAccess,
        directorOnly: user?.role === "DIRECTOR",
        coordinatorOnly: user?.role === "COORDINATOR",
        yardOnly: user?.role === "YARD",
        signOut,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}
