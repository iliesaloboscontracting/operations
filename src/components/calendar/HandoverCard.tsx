"use client";

// "New jobs to set up (N)" on the calendar (Ilies approved 1 Dec 2026; rules in lib/handover/rules.ts, runbook
// docs/handover/HANDOVER-SYNC.md): the won-job folders in SharePoint's "Hand over (Operations ready)" that nobody has
// dealt with yet, sent by the laptop's daily scan (folder and file NAMES only). Managers and Admins decide - Set up
// project (the normal project form, prefilled - nothing is made until Save), Already set up (link a project) or Not a
// job (with a reason); the coordinator sees the list read-only. Names are untrusted text - shown as data, never as links.
import { useCallback, useEffect, useState } from "react";
import { FolderInput } from "lucide-react";
import ProjectSelect from "@/components/ProjectSelect";
import { useAuth } from "@/components/AuthProvider";
import { apiFetch, serverErrorMessage } from "@/lib/apiFetch";
import type { PickerProject } from "@/lib/projectPicker";
import { DISMISS_REASONS, mayReadHandover, type HandoverFolderDTO, type HandoverScanDTO } from "@/lib/handover/rules";

interface Reply { on: boolean; canDecide: boolean; folders: HandoverFolderDTO[]; counts: Record<string, number>; lastScan: HandoverScanDTO | null }

const fmtDate = (iso: string) => new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney", day: "numeric", month: "short" }).format(new Date(iso));
const fmtWhen = (iso: string) =>
  new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
const input = "rounded-md border border-edge bg-panel2 px-2 py-1 text-xs text-gray-200 focus:outline-none focus:ring-1 focus:ring-brand-500";
const OTHER = "OTHER";

export default function HandoverCard({
  projects, onSetUp, onProjectsChanged,
}: {
  projects: PickerProject[];
  onSetUp: (initial: Record<string, unknown>, onDone: (projectId: string) => Promise<void>) => void;
  onProjectsChanged: () => void;
}) {
  const { user } = useAuth();
  const allowed = mayReadHandover(user?.role);
  const [data, setData] = useState<Reply | null>(null);
  const [all, setAll] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!allowed) return;
    const res = await apiFetch(`/api/calendar/handover${all ? "?all=1" : ""}`);
    if (!res.ok) return setData(null);
    setData(await res.json());
  }, [allowed, all]);
  useEffect(() => { load(); }, [load]);

  const decide = useCallback(
    async (f: HandoverFolderDTO, body: Record<string, unknown>) => {
      setError(null);
      const res = await apiFetch(`/api/calendar/handover/${f.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, expectedStatus: f.status }),
      });
      if (!res.ok) {
        const msg = await serverErrorMessage(res, "Couldn't save that");
        setError(msg);
        await load();
        throw new Error(msg);
      }
      await load();
    },
    [load]
  );

  if (!allowed || !data || !data.on) return null;
  const newCount = data.counts.NEW ?? 0;
  const decided = (data.counts.LINKED ?? 0) + (data.counts.DISMISSED ?? 0);
  const scan = data.lastScan;
  if (newCount === 0 && !scan?.stale && !all) {
    // Nothing waiting: one quiet line, so the calendar stays the calendar.
    return (
      <div className="mb-3 flex flex-wrap items-center gap-2 text-[11px] text-gray-500">
        <FolderInput size={13} aria-hidden /> New jobs to set up: none
        {scan && <span>· last sync from the laptop {fmtWhen(scan.generatedAt ?? scan.at)}</span>}
        {decided > 0 && <button type="button" onClick={() => setAll(true)} className="text-gray-400 hover:underline">show decided ({decided})</button>}
      </div>
    );
  }
  const shown = all ? data.folders : data.folders.filter((f) => f.status === "NEW");
  return (
    <details open className="mb-3 rounded-lg border border-amber-500/30 bg-panel px-3 py-2 text-sm">
      <summary className="flex cursor-pointer select-none flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wide text-amber-300">
        <FolderInput size={14} aria-hidden /> New jobs to set up ({newCount})
        <span className="font-normal normal-case tracking-normal text-gray-500">from SharePoint &quot;Hand over (Operations ready)&quot;</span>
      </summary>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-gray-500">
        {scan ? (
          <span className={scan.stale ? "font-semibold text-amber-300" : ""}>
            Last sync from the laptop: {fmtWhen(scan.generatedAt ?? scan.at)}
            {scan.stale && " - over 3 days ago, check the laptop's Hand-over scan task"}
            {!scan.ok && ` - the last file couldn't be read (${scan.note ?? "unknown"})`}
          </span>
        ) : (
          <span className="font-semibold text-amber-300">No scan from the laptop yet</span>
        )}
        {scan?.ok && scan.truncated && (
          <span className="font-semibold text-amber-300">List cut at 500 - {scan.folderTotal ?? "more"} folders in total</span>
        )}
        {scan?.ok && scan.droppedNames > 0 && <span>{scan.droppedNames} file name{scan.droppedNames === 1 ? "" : "s"} couldn&apos;t be shown</span>}
        {!data.canDecide && <span>View only - a Manager or Admin sets these up.</span>}
        <button type="button" onClick={() => setAll((v) => !v)} className="text-gray-400 hover:underline">
          {all ? "Hide decided" : `Show decided (${decided})`}
        </button>
      </div>
      {error && <div className="mt-2 rounded border border-red-500/20 bg-red-500/10 px-2 py-1 text-xs text-red-400">{error}</div>}
      <ul className="mt-2 divide-y divide-edge">
        {shown.map((f) => (
          <FolderRow key={f.id} f={f} canDecide={data.canDecide} projects={projects} decide={decide} onSetUp={onSetUp} onProjectsChanged={onProjectsChanged} />
        ))}
        {shown.length === 0 && <li className="py-2 text-xs text-gray-500">Nothing here.</li>}
      </ul>
    </details>
  );
}

function FolderRow({
  f, canDecide, projects, decide, onSetUp, onProjectsChanged,
}: {
  f: HandoverFolderDTO;
  canDecide: boolean;
  projects: PickerProject[];
  decide: (f: HandoverFolderDTO, body: Record<string, unknown>) => Promise<void>;
  onSetUp: (initial: Record<string, unknown>, onDone: (projectId: string) => Promise<void>) => void;
  onProjectsChanged: () => void;
}) {
  const [mode, setMode] = useState<null | "link" | "dismiss">(null);
  const [projectId, setProjectId] = useState("");
  const [pick, setPick] = useState("");
  const [other, setOther] = useState("");
  const [busy, setBusy] = useState(false);
  const reason = pick === OTHER ? other.trim() : pick;
  const run = async (body: Record<string, unknown>) => {
    setBusy(true);
    try { await decide(f, body); setMode(null); } catch { /* shown above */ } finally { setBusy(false); }
  };
  const setUp = () =>
    onSetUp(
      {
        name: f.workingName,
        ...(f.quoteNos.length === 1 ? { quoteNo: f.quoteNos[0] } : {}),
        status: "ACTIVE", dayStart: "7am", dayEnd: "3:30pm", unpaidBreakMinutes: 30,
      },
      async (pid) => { await decide(f, { action: "SET_UP", projectId: pid }); onProjectsChanged(); }
    );
  return (
    <li className="py-2">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="font-semibold text-gray-100">{f.folderName}</span>
        <span className="text-[11px] text-gray-500">first seen {fmtDate(f.firstSeenAt)}</span>
        {f.dateHint && <span className="text-[11px] text-gray-500">· folder date {f.dateHint}</span>}
        {f.quoteNos.map((q) => (
          <span key={q} className="rounded bg-panel2 px-1.5 text-[10px] font-semibold text-gray-300">quote {q}</span>
        ))}
        {f.gone && <span className="rounded bg-gray-500/20 px-1.5 text-[10px] text-gray-400">no longer in the folder</span>}
        {f.status !== "NEW" && (
          <span className={`rounded px-1.5 text-[10px] font-semibold ${f.status === "LINKED" ? "bg-emerald-500/15 text-emerald-300" : "bg-gray-500/20 text-gray-300"}`}>
            {f.status === "LINKED" ? `Set up: ${f.projectName ?? "a project"}` : "Not a job"}
            {f.decidedByName ? ` · ${f.decidedByName}` : ""}
            {f.decidedAt ? `, ${fmtDate(f.decidedAt)}` : ""}
          </span>
        )}
      </div>
      {f.dismissReason && <div className="text-[11px] text-gray-500">Why: {f.dismissReason}</div>}
      {f.hints.length > 0 && (
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-sky-300">
          Looks like it may be set up already:
          {f.hints.map((h) => (
            <span key={h.projectId} className="flex items-center gap-1">
              <span className="text-gray-200">{h.name}</span> <span className="text-gray-500">({h.why})</span>
              {canDecide && f.status === "NEW" && (
                <button type="button" disabled={busy} onClick={() => run({ action: "LINK", projectId: h.projectId })} className="rounded border border-sky-400/40 px-1.5 text-sky-200 hover:bg-sky-500/10 disabled:opacity-50">
                  It&apos;s this one
                </button>
              )}
            </span>
          ))}
        </div>
      )}
      {f.files.length === 0 ? (
        // No names (an empty folder, or a reader who can't decide - HO-004): just how many.
        <div className="mt-0.5 text-[11px] text-gray-500">{f.fileCount} file{f.fileCount === 1 ? "" : "s"}</div>
      ) : (
        <details className="mt-0.5 text-[11px] text-gray-500">
          <summary className="cursor-pointer select-none">{f.fileCount} file{f.fileCount === 1 ? "" : "s"}</summary>
          <ul className="mt-1 max-h-40 overflow-y-auto pl-3">
            {f.files.map((n) => <li key={n} className="break-all">{n}</li>)}
            {f.fileCount > f.files.length && <li>... and {f.fileCount - f.files.length} more</li>}
          </ul>
        </details>
      )}
      {canDecide && f.status === "NEW" && (
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <button type="button" disabled={busy} onClick={setUp} className="rounded-md bg-brand-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-brand-500 disabled:opacity-50">
            Set up project
          </button>
          <button type="button" disabled={busy} onClick={() => setMode(mode === "link" ? null : "link")} className="rounded-md border border-edge px-2.5 py-1 text-xs text-gray-200 hover:bg-panel2">
            Already set up
          </button>
          <button type="button" disabled={busy} onClick={() => setMode(mode === "dismiss" ? null : "dismiss")} className="rounded-md border border-edge px-2.5 py-1 text-xs text-gray-400 hover:bg-panel2">
            Not a job
          </button>
        </div>
      )}
      {mode === "link" && (
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <ProjectSelect projects={projects} value={projectId} onChange={setProjectId} noneLabel="Pick the project..." className={input} ariaLabel="Project" onReactivated={onProjectsChanged} />
          <button type="button" disabled={busy || !projectId} onClick={() => run({ action: "LINK", projectId })} className="rounded-md bg-brand-600 px-2.5 py-1 text-xs font-medium text-white disabled:opacity-40">
            Link
          </button>
        </div>
      )}
      {mode === "dismiss" && (
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <select className={input} value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Why it isn't a job">
            <option value="">Why? (kept with the folder)</option>
            {DISMISS_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
            <option value={OTHER}>Other - type it...</option>
          </select>
          {pick === OTHER && <input className={input} value={other} onChange={(e) => setOther(e.target.value)} placeholder="Reason" maxLength={300} />}
          <button type="button" disabled={busy || reason.length < 2} onClick={() => run({ action: "DISMISS", reason })} className="rounded-md bg-gray-600 px-2.5 py-1 text-xs font-medium text-white disabled:opacity-40">
            Not a job
          </button>
        </div>
      )}
      {canDecide && f.status !== "NEW" && (
        <button type="button" disabled={busy} onClick={() => run({ action: "REOPEN" })} className="mt-1 text-[11px] text-gray-400 hover:underline">
          Put back on the list
        </button>
      )}
    </li>
  );
}
