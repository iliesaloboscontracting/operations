"use client";

// The Fleetlog panel on the Sign-ins page (9 Dec 2026, READ ONLY - Managers / Admins; it hides itself for anyone the
// server refuses, Operations AI included): connection status, the last read, this month's requests, Refresh now, which
// Fleetlog vehicle is which of our trucks (the office can set it), and the page's day's trips per truck. Fleetlog is
// only ever read; nothing here changes a sign-in or its hours.
import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { apiFetch } from "@/lib/apiFetch";

type Status = {
  connection: "NOT_SET_UP" | "OFF" | "OK" | "ERROR" | "NOT_READ_YET";
  lastRun: { kind: string; by: string | null; at: string; outcome: string; errorType: string | null; requests: number; days: string[] } | null;
  lastOkAt: string | null;
  monthRequests: number;
  monthCap: number;
  fleetlogMonthlyLimit: number;
  unreadable: { rows: number; days: string[] };
  vehicles: { fleetlogId: number; name: string; licence: string | null; override: string | null; truckId: string | null; truckName: string | null; how: "NOT_OURS" | "OFFICE" | "REGO" | "NONE" }[];
  trucksNotLinked: { id: string; name: string }[];
  trucks: { id: string; name: string }[];
};
type Trips = {
  day: string; read: boolean; complete: boolean; readAt: string | null; unreadable: number;
  vehicles: { fleetlogId: number; name: string; truck: string | null; trips: { on: string; off: string | null; from: string | null; to: string | null; km: number | null; driveMin: number | null; idleMin: number | null; finished: boolean }[] }[];
};

const CONNECTION: Record<Status["connection"], { text: string; tone: string }> = {
  NOT_SET_UP: { text: "Not set up - the token hasn't been added on the server", tone: "text-gray-400" },
  OFF: { text: "Switched off (FLEETLOG=off)", tone: "text-gray-400" },
  OK: { text: "OK", tone: "text-emerald-400" },
  ERROR: { text: "Last read failed", tone: "text-amber-400" },
  NOT_READ_YET: { text: "Set up - not read yet", tone: "text-gray-300" },
};
const HOW: Record<string, string> = { REGO: "by rego", OFFICE: "set by the office", NOT_OURS: "not ours", NONE: "not linked" };
const when = (iso: string) => new Date(iso).toLocaleString("en-AU", { timeZone: "Australia/Sydney", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export default function FleetlogPanel({ date }: { date: string }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [trips, setTrips] = useState<Trips | null>(null);
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    const r = await apiFetch("/api/fleetlog");
    if (r.status === 401 || r.status === 403) return setHidden(true);
    if (r.ok) setStatus(await r.json());
  }, []);
  const loadTrips = useCallback(async () => {
    const r = await apiFetch(`/api/fleetlog/trips?date=${date}`);
    if (r.ok) setTrips(await r.json());
  }, [date]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (open && !hidden) loadTrips(); }, [open, hidden, loadTrips]);

  if (hidden || !status) return null;
  const c = CONNECTION[status.connection];
  const refresh = async () => {
    setBusy(true);
    setNote(null);
    const r = await apiFetch("/api/fleetlog/refresh", { method: "POST" });
    const b = await r.json().catch(() => ({}));
    setBusy(false);
    setNote(r.ok ? `Read ${b.trips} trip${b.trips === 1 ? "" : "s"} (${b.requests} request${b.requests === 1 ? "" : "s"}).` : b.error ?? "That didn't work.");
    load();
    if (open) loadTrips();
  };
  const link = async (fleetlogId: number, truckId: string | null, seen: string | null) => {
    // FL-006: sends the link it showed; if someone changed it since, the server says "This vehicle just changed".
    const r = await apiFetch(`/api/fleetlog/vehicles/${fleetlogId}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ truckId, seen }) });
    if (!r.ok) setNote((await r.json().catch(() => ({}))).error ?? "That didn't work.");
    load();
  };

  return (
    <section className="rounded-xl border border-edge bg-panel p-3 text-sm" data-testid="fleetlog-panel">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold text-gray-200">Fleetlog (truck GPS)</h2>
        {(status.connection === "OK" || status.connection === "ERROR" || status.connection === "NOT_READ_YET") && (
          <button className="flex items-center gap-1 rounded-lg border border-edge px-2 py-1 text-xs text-gray-300 hover:bg-panel2 disabled:opacity-50" onClick={refresh} disabled={busy}>
            <RefreshCw size={12} className={busy ? "animate-spin" : ""} /> Refresh now
          </button>
        )}
      </div>
      <p className="mt-1 text-[11px] text-gray-500">Read only. Trips are matched to truck sign-ins as a check - the sign-in stays the record.</p>
      <dl className="mt-2 space-y-0.5 text-xs">
        <div><dt className="inline text-gray-500">Connection: </dt><dd className={`inline ${c.tone}`}>{c.text}{status.lastRun?.outcome === "FAILED" && status.lastRun.errorType ? ` (${status.lastRun.errorType})` : ""}</dd></div>
        {status.lastRun && <div><dt className="inline text-gray-500">Last read: </dt><dd className="inline text-gray-300">{when(status.lastRun.at)} - {status.lastRun.kind === "REFRESH" ? `Refresh by ${status.lastRun.by ?? "someone"}` : "nightly"}, {status.lastRun.outcome.toLowerCase()}</dd></div>}
        <div><dt className="inline text-gray-500">Requests this month: </dt><dd className="inline text-gray-300">{status.monthRequests} of {status.monthCap} (Fleetlog allows {status.fleetlogMonthlyLimit})</dd></div>
      </dl>
      {status.unreadable.rows > 0 && (
        <p className="mt-2 text-xs text-amber-300" data-testid="fleetlog-unreadable">
          {status.unreadable.rows} row{status.unreadable.rows === 1 ? "" : "s"} from Fleetlog couldn&apos;t be read ({status.unreadable.days.join(", ")}) - those days show &quot;Fleetlog data unclear&quot;, not &quot;No Fleetlog trips&quot;.
        </p>
      )}
      {note && <div className="mt-2 rounded-md bg-panel2 px-2 py-1 text-xs text-gray-300">{note}</div>}
      {status.vehicles.length > 0 && (
        <div className="mt-3">
          <div className="mb-1 text-xs font-semibold text-gray-300">Fleetlog vehicles</div>
          <ul className="space-y-1">
            {status.vehicles.map((v) => (
              <li key={v.fleetlogId} className="flex flex-wrap items-center gap-1.5 text-xs" data-testid="fleetlog-vehicle">
                <span className="min-w-0 flex-1 truncate text-gray-200">{v.name}{v.licence ? ` (${v.licence})` : ""}</span>
                <select
                  className="max-w-[11rem] rounded border border-edge bg-panel2 px-1 py-0.5 text-xs text-gray-200"
                  value={v.how === "NOT_OURS" ? "NONE" : v.how === "OFFICE" ? v.truckId ?? "" : ""}
                  onChange={(e) => link(v.fleetlogId, e.target.value === "" ? null : e.target.value, v.override)}
                  aria-label={`Which truck is ${v.name}`}
                >
                  <option value="">{v.how === "REGO" ? `By rego: ${v.truckName}` : "Automatic (by rego) - none"}</option>
                  <option value="NONE">Not one of our trucks</option>
                  {status.trucks.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
                <span className={`text-[10px] ${v.truckId ? "text-gray-500" : "text-amber-400"}`}>{HOW[v.how]}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {status.trucksNotLinked.length > 0 && status.connection !== "NOT_SET_UP" && (
        <p className="mt-2 text-xs text-amber-300">Our trucks with no Fleetlog vehicle: {status.trucksNotLinked.map((t) => t.name).join(", ")}</p>
      )}
      {status.connection !== "NOT_SET_UP" && (
        <div className="mt-3">
          <button className="text-xs text-brand-300 underline" onClick={() => setOpen(!open)}>{open ? "Hide" : "Show"} this day&apos;s trips</button>
          {open && trips && (
            <div className="mt-1 space-y-2 text-xs" data-testid="fleetlog-trips">
              {!trips.read && <p className="text-gray-500">This day hasn&apos;t been read from Fleetlog yet.</p>}
              {trips.read && !trips.complete && <p className="text-gray-500">Read during the day ({trips.readAt ? when(trips.readAt) : ""}) - the night&apos;s read completes it.</p>}
              {trips.read && trips.unreadable > 0 && <p className="text-amber-300">{trips.unreadable} row{trips.unreadable === 1 ? "" : "s"} from Fleetlog couldn&apos;t be read for this day.</p>}
              {trips.read && trips.vehicles.length === 0 && <p className="text-gray-500">No trips.</p>}
              {trips.vehicles.map((v) => (
                <div key={v.fleetlogId}>
                  <div className="font-medium text-gray-200">{v.truck ?? v.name}</div>
                  <ul className="ml-2 text-gray-400">
                    {v.trips.map((t, i) => (
                      <li key={i}>
                        {t.on}–{t.off ?? "still going"}{t.km != null ? ` · ${t.km} km` : ""}{t.driveMin != null ? ` · ${t.driveMin} min` : ""}{t.idleMin ? ` (idle ${t.idleMin})` : ""}
                        {(t.from || t.to) && <div className="truncate text-[10px] text-gray-500">{t.from ?? "?"} → {t.to ?? "?"}</div>}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
