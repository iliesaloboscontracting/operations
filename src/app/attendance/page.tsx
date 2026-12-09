"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import PageShell from "@/components/PageShell";
import { useAuth } from "@/components/AuthProvider";
import AttendanceJobCard from "@/components/attendance/AttendanceJobCard";
import PosterPanel from "@/components/attendance/PosterPanel";
import TravelLegs from "@/components/attendance/TravelLegs";
import TipRuns from "@/components/attendance/TipRuns";
import SigninMessagesPanel from "@/components/attendance/SigninMessagesPanel";
import PhonesPanel from "@/components/attendance/PhonesPanel";
import FleetlogPanel from "@/components/fleetlog/FleetlogPanel";
import type { FleetlogBadge } from "@/lib/fleetlog/rules";
import type { AttendanceData, AttendanceJob } from "@/components/attendance/types";
import { flagSummary, type SigninFlagSummary } from "@/lib/signinFlags";
import { isMarked, unexplained } from "@/lib/absence/rules";
import { NoShowList } from "@/components/attendance/NotInToday";
import { apiFetch } from "@/lib/apiFetch";
import { localISODate } from "@/lib/resource";
import type { ResourceDTO } from "@/lib/types";

// Sign-ins (19 Oct 2026): who signed in and out on each site, the hours that
// works out to, and what needs a look. Crew sign in by scanning the
// supervisor's QR or the site poster; only the office (Manager+) changes a
// time here, with a reason that's kept.

function Tile({ label, value, tone = "" }: { label: string; value: number; tone?: string }) {
  return (
    <div className="rounded-lg border border-edge bg-panel px-4 py-2">
      <div className="text-[10px] uppercase tracking-widest text-gray-500">{label}</div>
      <div className={`text-2xl font-bold ${value ? tone || "text-gray-100" : "text-gray-100"}`}>{value}</div>
    </div>
  );
}

type FilterKey = keyof SigninFlagSummary;
const ROW_FILTER: Record<Exclude<FilterKey, "noSignIn">, string[]> = { toConfirm: ["TO_CONFIRM"], late: ["LATE_IN"], longDay: ["LONG_SHIFT", "LONG_DAY"], location: ["NO_LOCATION", "FAR_FROM_SITE"] };
const STRIP: { key: FilterKey; label: string; showing: string }[] = [
  { key: "toConfirm", label: "to confirm", showing: "poster and new-phone sign-ins waiting to be confirmed" },
  { key: "late", label: "late", showing: "signed in over an hour after the start" },
  { key: "longDay", label: "long day", showing: "signed out over 2h after the finish, or over 12h" },
  { key: "noSignIn", label: "no sign-in", showing: "on the board with no sign-in anywhere that day" },
  { key: "location", label: "no location / far", showing: "site poster sign-ins with no location shared, or far from the site" },
];

const shiftDate = (iso: string, days: number) => {
  const d = new Date(iso + "T00:00:00");
  d.setDate(d.getDate() + days);
  return localISODate(d);
};

export default function AttendancePage() {
  const { canEdit, isAdmin, coordinatorOnly } = useAuth();
  // "Not in today" (23 Nov 2026, Ilies: "alex can too"): Managers, Admins and the coordinator mark Sick / Not in.
  const canMark = canEdit || coordinatorOnly;
  const [date, setDate] = useState(() => localISODate());
  const [data, setData] = useState<AttendanceData | null>(null);
  const [people, setPeople] = useState<ResourceDTO[]>([]);
  const [projects, setProjects] = useState<{ id: string; name: string; status: string }[]>([]);
  const [vehicles, setVehicles] = useState<ResourceDTO[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [fleetlog, setFleetlog] = useState<Record<string, FleetlogBadge>>({});

  const load = useCallback(async () => {
    const res = await apiFetch(`/api/attendance?date=${date}`);
    if (!res.ok) return setError(res.status === 403 ? "Sign-ins are for managers." : "Couldn't load sign-ins.");
    setError(null);
    setData(await res.json());
    // Fleetlog marks on the truck sign-ins (9 Dec 2026, read only): Managers / Admins - a refusal (the coordinator,
    // Operations AI) just means no marks.
    if (canEdit) {
      const fl = await apiFetch(`/api/fleetlog/signins?date=${date}`).catch(() => null);
      setFleetlog(fl?.ok ? ((await fl.json()).badges ?? {}) : {});
    }
  }, [date, canEdit]);
  useEffect(() => {
    load();
  }, [load]);
  // The people and truck pickers are for the office's changes - a view-only login (the coordinator, 2 Nov 2026)
  // doesn't load them (the registers refuse him).
  useEffect(() => {
    apiFetch("/api/projects").then(async (r) => r.ok && setProjects(await r.json()));
    if (!canEdit) return;
    apiFetch("/api/resources?type=PERSONNEL").then(async (r) => r.ok && setPeople(((await r.json()) as ResourceDTO[]).filter((p) => p.type === "PERSONNEL")));
    apiFetch("/api/resources?type=VEHICLE").then(async (r) => r.ok && setVehicles(((await r.json()) as ResourceDTO[]).filter((v) => v.type === "VEHICLE")));
  }, [canEdit]);
  // Today's page keeps itself current while it's open.
  useEffect(() => {
    if (!data || date !== data.today) return;
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [data, date, load]);

  const groups = data ? [...data.points, ...data.jobs] : [];
  const rows = groups.flatMap((j) => j.rows);
  const has = (f: string) => rows.filter((r) => r.flags.includes(f)).length;
  // The summary strip (10 Nov 2026): tap one to see only those; tap again (or "Show all") for everything.
  const [filter, setFilter] = useState<FilterKey | null>(null);
  useEffect(() => setFilter(null), [date]);
  const summary = data ? data.summary ?? flagSummary(groups) : null;
  const shown = (g: AttendanceJob): AttendanceJob =>
    !filter ? g
    : filter === "noSignIn" ? { ...g, rows: [], noShows: g.noShows.filter((n) => n.nowhere && !isMarked(n)) } // marked Sick / Not in: explained (23 Nov 2026)
    : { ...g, rows: g.rows.filter((r) => ROW_FILTER[filter].some((f) => r.flags.includes(f))), noShows: [] };
  const keep = (g: AttendanceJob) => !filter || g.rows.length > 0 || g.noShows.length > 0;
  const pointsShown = data ? data.points.map(shown).filter(keep) : [];
  const jobsShown = data ? data.jobs.map(shown).filter(keep) : [];

  return (
    <PageShell title="Sign-ins" subtitle="Who signed in and out - at the office, the yard, in the trucks and on each site - and the hours it works out to.">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <button className="rounded-lg border border-edge p-1.5 text-gray-300 hover:bg-panel2" onClick={() => setDate(shiftDate(date, -1))} aria-label="Previous day"><ChevronLeft size={16} /></button>
        <input type="date" className="rounded-lg border border-edge bg-panel2 px-2.5 py-1.5 text-sm text-gray-200" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
        <button className="rounded-lg border border-edge p-1.5 text-gray-300 hover:bg-panel2" onClick={() => setDate(shiftDate(date, 1))} aria-label="Next day"><ChevronRight size={16} /></button>
        {data && date !== data.today && (
          <button className="rounded-lg border border-edge px-2.5 py-1.5 text-xs text-gray-300 hover:bg-panel2" onClick={() => setDate(data.today)}>Today</button>
        )}
        {/* NI-002 (23 Nov 2026): tomorrow's page lists each job's crew to mark someone off ahead */}
        {data && canMark && date === data.today && (
          <button className="rounded-lg border border-edge px-2.5 py-1.5 text-xs text-gray-300 hover:bg-panel2" onClick={() => setDate(shiftDate(data.today, 1))} data-testid="mark-tomorrow">
            Mark someone off for tomorrow
          </button>
        )}
      </div>
      {error && <div className="mb-3 rounded-md bg-red-900/30 px-3 py-2 text-xs text-red-300">{error}</div>}
      {!data ? (
        !error && <div className="py-10 text-center text-sm text-gray-500">Loading...</div>
      ) : (
        <>
          {/* What needs sorting for this day (10 Nov 2026) - information only, never blocks anything. */}
          {summary && (
            <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
              {STRIP.map((s) => (
                <button
                  key={s.key}
                  onClick={() => setFilter(filter === s.key ? null : s.key)}
                  aria-pressed={filter === s.key}
                  className={`rounded-full border px-3 py-1 ${filter === s.key ? "border-brand-500 bg-brand-600/20 text-brand-200" : summary[s.key] ? "border-amber-500/50 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20" : "border-edge text-gray-400 hover:bg-panel2"}`}
                >
                  <b>{summary[s.key]}</b> {s.label}
                </button>
              ))}
              {filter && (
                <span className="text-xs text-gray-400">
                  Showing only {STRIP.find((s) => s.key === filter)?.showing}.{" "}
                  <button className="text-brand-300 underline" onClick={() => setFilter(null)}>Show all</button>
                </span>
              )}
            </div>
          )}
          <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-5">
            <Tile label={date === data.today ? "On site now" : "Didn't sign out"} value={has(date === data.today ? "STILL_ON" : "NO_SIGN_OUT")} tone={date === data.today ? "text-emerald-400" : "text-amber-500"} />
            <Tile label="Signed in" value={rows.filter((r) => r.status !== "REJECTED").length} />
            <Tile label="To confirm" value={has("TO_CONFIRM")} tone="text-amber-500" />
            {/* Not counting anyone marked Sick / Not in for the day (23 Nov 2026) */}
            <Tile label="Expected, not signed in" value={groups.reduce((n, j) => n + unexplained(j.noShows).length, 0)} tone="text-amber-500" />
            <Tile label="Other flags" value={has("NOT_ALLOCATED") + has("SHARED_PHONE") + has("MOVED") + has("ODD_HOURS") + has("LONG_DAY") + has("MARKED_NOT_IN")} tone="text-amber-500" />
          </div>
          {/* Fixes 2c / 5a (2 Nov 2026): what still needs the office this morning. */}
          {data.gaps && data.gaps.noSignOutYesterday.length > 0 && (
            <div className="mb-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200">
              <b>{data.gaps.noSignOutYesterday.length} sign-in{data.gaps.noSignOutYesterday.length === 1 ? "" : "s"} from yesterday with no sign-out</b> - they count no hours until a time is set (go back a day to fix them):{" "}
              {data.gaps.noSignOutYesterday.map((o) => `${o.name}${o.company ? ` (${o.company})` : ""} - ${o.site}`).join("; ")}
            </div>
          )}
          {data.gaps && data.gaps.notSignedIn.length > 0 && (
            <div className="mb-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200">
              <b>Not signed in an hour after the start:</b> {data.gaps.notSignedIn.map((j) => `${j.site}: ${j.names.join(", ")}`).join("; ")}
            </div>
          )}
          <div className="grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <div className="min-w-0 space-y-3">
              {filter && pointsShown.length === 0 && jobsShown.length === 0 && <p className="text-sm text-gray-500">Nothing to show for this day.</p>}
              {pointsShown.length > 0 && <h2 className="text-sm font-semibold text-gray-200">Office, yard &amp; trucks</h2>}
              {pointsShown.map((j) => (
                <AttendanceJobCard key={j.id} job={j} date={date} filtered={!!filter} canEdit={canEdit} canMark={canMark} canRemove={isAdmin} people={people} handover={null} onChanged={load} fleetlog={fleetlog} />
              ))}
              {(!filter || jobsShown.length > 0) && <h2 className="pt-3 text-sm font-semibold text-gray-200">Sites</h2>}
              {!filter && data.jobs.length === 0 && <p className="text-sm text-gray-500">No jobs on the board for this day.</p>}
              {jobsShown.map((j) => {
                const h = data.handovers.find((x) => x.jobId === j.id);
                return (
                  <div key={j.id}>
                  <AttendanceJobCard
                    key={j.id}
                    job={j}
                    date={date}
                    filtered={!!filter}
                    canEdit={canEdit}
                    canMark={canMark}
                    canRemove={isAdmin}
                    people={people}
                    handover={h ? { name: h.resource?.name ?? "someone", expiresAt: h.expiresAt } : null}
                    onChanged={load}
                    supervisor={data.supervisor}
                    fleetlog={fleetlog}
                  />
                  {/* Regional travel legs for this job (2 Nov 2026) */}
                  {!filter && <TravelLegs legs={(data.travel ?? []).filter((t) => t.jobId === j.id)} canEdit={canEdit} onChanged={load} />}
                  {/* Regional tip runs counted to this shift (19 Nov 2026) */}
                  {!filter && <TipRuns runs={(data.tipRuns ?? []).filter((r) => r.jobId === j.id)} canEdit={canEdit} onChanged={load} />}
                  </div>
                );
              })}
              {/* Travel for a job not listed here (e.g. since completed) */}
              {!filter && <TravelLegs legs={(data.travel ?? []).filter((t) => !data.jobs.some((j) => j.id === t.jobId))} canEdit={canEdit} onChanged={load} />}
              {!filter && <TipRuns runs={(data.tipRuns ?? []).filter((r) => !data.jobs.some((j) => j.id === r.jobId))} canEdit={canEdit} onChanged={load} />}
              {/* Sick / Not in marks for people no card lists (taken off the board since, or signed in after all) - 23 Nov 2026 */}
              {!filter && (data.otherMarks ?? []).length > 0 && (
                <div className="rounded-xl border border-edge bg-panel px-3.5 py-2 text-xs" data-testid="other-marks">
                  <div className="mb-1 font-semibold text-gray-300">Marked not in - not listed on a card above ({data.otherMarks!.length})</div>
                  <NoShowList noShows={data.otherMarks!} date={date} canEdit={false} canMark={canMark} onChanged={load} />
                </div>
              )}
            </div>
            <div className="min-w-0 space-y-6">
              {/* Message at sign-in (23 Nov 2026): Managers, Admins and the coordinator, as "Not in today". */}
              {canMark && <SigninMessagesPanel />}
              <PosterPanel projects={projects} vehicles={vehicles} posters={data.posters} canEdit={canEdit} onChanged={load} />
              {/* Phone binding (30 Nov 2026): who each crew phone is set up for; Managers / Admins release one. */}
              <PhonesPanel canEdit={canEdit} />
              {/* Fleetlog (truck GPS), read only (9 Dec 2026): Managers / Admins; hides itself for anyone else. */}
              {canEdit && <FleetlogPanel date={date} />}
            </div>
          </div>
        </>
      )}
    </PageShell>
  );
}
