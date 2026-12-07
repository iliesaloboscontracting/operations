"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { FileWarning } from "lucide-react";
import { apiFetch } from "@/lib/apiFetch";

// SWMS sign-off (Ilies, 8 Dec 2026): a small "SWMS" mark on a person's tile on the board when they haven't signed the
// current SWMS of that job's project - information only, it never blocks or warns on an allocation. Like the
// expired-ticket flag (compliance/TicketFlags.tsx). `refresh` changes when the board's allocations change, so someone
// just put on a site shows the mark straight away. The route is Managers, Admins and the coordinator - pass `enabled`.
type Flags = Record<string, string[]>; // jobId -> resourceIds
const Ctx = createContext<Flags>({});

export function SwmsFlagsProvider({ enabled, date, refresh, children }: { enabled: boolean; date: string; refresh: string; children: React.ReactNode }) {
  const [flags, setFlags] = useState<Flags>({});
  useEffect(() => {
    if (!enabled || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    let live = true;
    apiFetch(`/api/site-documents/signoff/flags?date=${date}`).then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (live && d) setFlags(d.flags ?? {}); }).catch(() => undefined);
    return () => { live = false; };
  }, [enabled, date, refresh]);
  return <Ctx.Provider value={flags}>{children}</Ctx.Provider>;
}

export function SwmsFlagBadge({ jobId, resourceId }: { jobId: string; resourceId: string }) {
  const f = useContext(Ctx)[jobId];
  if (!f?.includes(resourceId)) return null;
  const title = "Hasn't signed this site's SWMS - sign them on at the pre-start (Documents → SWMS sign-off).";
  return (
    <span title={title} aria-label={title} className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-amber-900/80 px-1 py-0.5 text-[9px] font-bold uppercase text-amber-200">
      <FileWarning size={10} strokeWidth={2.5} aria-hidden />SWMS
    </span>
  );
}
