"use client";

// Board drafts (Ilies, 2 Dec 2026). The coordinator: the live board for a day with his open draft laid over it (each
// changed tile marked), and the tools to draft - put someone / something on a job, move them, take them off, add a job
// for an Active / Inactive project, cancel a job (reason), change a job's times or day brief - then "Ready for Ilies".
// Nothing here changes the live board. The owner: the same view, each change before -> after, anything that clashes
// with the live board now, and Confirm / Send back / Discard. Names, times and briefs only - no money anywhere.
// Which day (3 Dec 2026, Ilies: "Yes, build it" - Friday's changes were drafted and confirmed onto Thursday): the page
// opens on the next working day (or a later day's open draft), says the day in large type, and asks Alex before his
// first change on a draft for today, and the owner before confirming one (the server insists too: DRAFT_IS_TODAY).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, CalendarClock, Check, ChevronLeft, ChevronRight, Moon, Plus, RotateCcw, Send, Trash2, Undo2, X } from "lucide-react";
import PageShell from "@/components/PageShell";
import { useAuth } from "@/components/AuthProvider";
import { apiFetch, serverErrorMessage } from "@/lib/apiFetch";
import { saveWithDateCheck } from "@/lib/dateCheckPrompt";
import { todaySydney } from "@/lib/today";
import {
  DAY_LABEL, addDays, changesWord, confirmTodayText, dayTag, dayWords, defaultDraftDay, didYouMeanText, draftHeading, needsTodayAck,
  nextWorkingDay, partWord, sydneyNow, type DraftJob, type Problem,
} from "@/lib/boardDraft/rules";

type Change = { seq: number; kind: string; what: string; before: string; after: string; by: string | null; applied?: boolean };
type DraftInfo = { id: string; date: string; status: string; createdBy: string; updatedAt: string; readyAt: string | null; note: string | null; decidedBy: string | null; decidedAt: string | null; stale?: boolean };
type View = {
  date: string; today: string; editable: boolean; owner: boolean; coordinator: boolean;
  draft: DraftInfo | null; lastDecided: DraftInfo | null; appliedCount: number; totalCount: number;
  lastChanges: { seq: number; what: string; before: string; after: string; applied: boolean }[];
  jobs: DraftJob[]; problems: Problem[]; clashes: Problem[];
  changes: Change[]; withdrawn: (Change & { withdrawnAt: string })[]; opIds: Record<string, string>;
};
type Options = {
  resources: { id: string; name: string; type: string; category: string | null; role: string | null }[];
  projects: { id: string; name: string; jobNo: string | null; status: string; dayStart: string | null; dayEnd: string | null; nightStart: string | null; nightEnd: string | null }[];
};

const btn = "inline-flex items-center gap-1.5 rounded-lg border border-edge bg-panel2 px-2.5 py-1.5 text-xs font-medium text-gray-200 hover:border-brand-500/60 disabled:opacity-50";
const primary = "inline-flex items-center gap-1.5 rounded-lg bg-brand-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-600 disabled:opacity-50";
const input = "rounded-lg border border-edge bg-panel2 px-2.5 py-1.5 text-xs text-gray-200";
const TYPE_LABEL: Record<string, string> = { PERSONNEL: "People", EQUIPMENT: "Plant", ATTACHMENT: "Attachments", VEHICLE: "Vehicles", HIRE: "Hire" };
const STATUS_TEXT: Record<string, string> = {
  OPEN: "Drafting - not sent to Ilies yet",
  READY: "Ready - waiting for Ilies",
  SENT_BACK: "Sent back by Ilies",
  APPLYING: "Being confirmed",
  STOPPED: "Confirm stopped part way",
  CONFIRMED: "Confirmed - on the live board",
  PARTIAL: "Partly confirmed - stopped part way",
  DISCARDED: "Discarded",
};
const ACK_FOR_MS = 30 * 60_000; // "Yes, today" isn't asked again for 30 minutes (as the allocation guard)
type Ask = { text: string; yes: string; no: string; resolve: (yes: boolean) => void };
export type AskFn = (text: string, yes: string, no: string) => Promise<boolean>;
const label = (j: { title: string; shift: string }) => (j.shift === "NIGHT" ? `${j.title} (night)` : j.title);
const times = (s: string | null, e: string | null) => (s || e ? `${s ?? "?"} - ${e ?? "?"}` : "No times");

export default function BoardDraftPage() {
  const { loading } = useAuth();
  const [date, setDate] = useState<string | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [opts, setOpts] = useState<Options | null>(null);
  const [off, setOff] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [clashes, setClashes] = useState<Problem[] | null>(null);
  const [form, setForm] = useState<null | { kind: "ADD_JOB" } | { kind: "CANCEL" | "TIMES" | "BRIEF"; job: DraftJob }>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const todayAck = useRef(new Map<string, number>()); // day -> when Alex said "Yes, today"
  const askUser: AskFn = useCallback((text, yes, no) => new Promise<boolean>((resolve) => setAsk({ text, yes, no, resolve })), []);

  // A ?date= in the address wins; else a later day's open draft, else the next working day (never today).
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("date");
    if (q && /^\d{4}-\d{2}-\d{2}$/.test(q)) { setDate(q); return; }
    const today = todaySydney();
    const pick = (d: string) => { setDate(d); window.history.replaceState(null, "", `/board-draft?date=${d}`); };
    fetch("/api/board-drafts/summary")
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => pick(defaultDraftDay(today, Array.isArray(b?.drafts) ? b.drafts : [])))
      .catch(() => pick(nextWorkingDay(today)));
  }, []);

  const load = useCallback(async () => {
    if (!date) return;
    const res = await apiFetch(`/api/board-drafts?date=${date}`);
    if (res.status === 503) { setOff(true); return; }
    if (!res.ok) { setError(await serverErrorMessage(res, "Couldn't load the draft.")); setView(null); return; }
    setError(null);
    const v = (await res.json()) as View;
    setView(v);
    if (v.coordinator && v.editable) {
      const o = await apiFetch(`/api/board-drafts/options?date=${date}`);
      setOpts(o.ok ? await o.json() : null);
    }
  }, [date]);
  useEffect(() => { void load(); }, [load]);

  const go = (d: string) => {
    setDate(d); setClashes(null); setMsg(null); setForm(null);
    window.history.replaceState(null, "", `/board-draft?date=${d}`);
  };

  // One drafted change. On a draft for today (or an earlier day) Alex's first change of a session asks "did you mean
  // <next working day>?" - "Go to <day>" switches and changes nothing; "Yes, today" carries on for 30 minutes.
  const draft = async (payload: Record<string, unknown>) => {
    if (!date) return false;
    if (view && date <= view.today) {
      const at = todayAck.current.get(date);
      if (!at || Date.now() - at >= ACK_FOR_MS) {
        const next = nextWorkingDay(view.today);
        const yes = await askUser(didYouMeanText(date, view.today), date === view.today ? "Yes, today" : "Yes, this day", `Go to ${DAY_LABEL(next)}`);
        if (!yes) { go(next); return false; }
        todayAck.current.set(date, Date.now());
      }
    }
    setBusy(true); setMsg(null);
    try {
      const send = (dateCheckNote?: string) => apiFetch("/api/board-drafts/ops", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ date, ...payload, ...(dateCheckNote ? { dateCheckNote } : {}) }),
      });
      const res = payload.kind === "ADD_JOB" ? await saveWithDateCheck(send) : await send();
      if (!res.ok) { setMsg(await serverErrorMessage(res, "That change couldn't be drafted.")); return false; }
      await load();
      return true;
    } finally { setBusy(false); }
  };
  const post = async (url: string, body: Record<string, unknown> = {}, done?: string) => {
    setBusy(true); setMsg(null); setClashes(null);
    try {
      const res = await apiFetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const b = await res.json().catch(() => ({}));
      if (!res.ok) { setMsg(typeof b.error === "string" ? b.error : "That didn't work."); if (Array.isArray(b.clashes)) setClashes(b.clashes); await load(); return false; }
      if (done) setMsg(done);
      await load();
      return true;
    } finally { setBusy(false); }
  };

  const byType = useMemo(() => {
    const m = new Map<string, Options["resources"]>();
    for (const r of opts?.resources ?? []) m.set(r.type, [...(m.get(r.type) ?? []), r]);
    return [...m.entries()];
  }, [opts]);

  if (off) return <PageShell title="Board drafts"><p className="text-sm text-gray-400">Board drafts are switched off.</p></PageShell>;
  if (loading || !date) return <PageShell title="Board drafts"><p className="text-sm text-gray-500">Loading...</p></PageShell>;
  if (error && !view) return <PageShell title="Board drafts"><p className="text-sm text-red-300">{error}</p></PageShell>;
  if (!view) return <PageShell title="Board drafts"><p className="text-sm text-gray-500">Loading...</p></PageShell>;

  const d = view.draft;
  const coord = view.coordinator && view.editable;
  const seen = d ? { status: d.status, updatedAt: d.updatedAt } : null;
  const problemFor = (seq: number) => [...view.problems, ...(clashes ?? view.clashes)].filter((p) => p.seq === seq);
  const liveJobs = view.jobs.filter((j) => !j.cancelled);
  const canReady = coord && d && (d.status === "OPEN" || d.status === "SENT_BACK") && view.changes.length > 0;

  return (
    <PageShell
      title="Board drafts"
      subtitle={view.owner ? `${d ? `${d.createdBy.split(" ")[0]}'s` : "The coordinator's"} draft of the board - review each change, then confirm, send back or discard.` : "Plan a day's board. Nothing goes live until Ilies confirms."}
      actions={
        <div className="flex items-center gap-1.5">
          <button className={btn} disabled={date <= view.today} onClick={() => go(addDays(date, -1))} aria-label="Previous day"><ChevronLeft size={14} /></button>
          <input type="date" className={input} value={date} min={view.today} onChange={(e) => e.target.value && go(e.target.value)} />
          <button className={btn} onClick={() => go(addDays(date, 1))} aria-label="Next day"><ChevronRight size={14} /></button>
        </div>
      }
    >
      <div className="max-w-6xl space-y-4">
        {/* Which day - in large type, so a draft is never made for the wrong one */}
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-2xl font-bold tracking-tight text-gray-50 sm:text-3xl">Draft for {dayWords(date)}</h2>
          {dayTag(date, view.today) && (
            <span className={`rounded-full px-2.5 py-0.5 text-sm font-bold uppercase ${date === view.today ? "bg-red-500 text-white" : "bg-amber-500 text-black"}`}>{dayTag(date, view.today)}</span>
          )}
        </div>
        {/* Where the draft stands */}
        <div className={`rounded-xl border p-3 text-sm ${d ? "border-amber-500/50 bg-amber-500/10" : "border-edge bg-panel"}`}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-gray-100">{DAY_LABEL(date)}</span>
            {d ? (
              <>
                <span className="rounded-full bg-amber-500 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-black">Draft - not live until Ilies confirms</span>
                <span className="text-gray-300">{STATUS_TEXT[d.status] ?? d.status} - {view.appliedCount ? partWord(view.appliedCount, view.totalCount) : changesWord(view.changes.length)}</span>
              </>
            ) : (
              <span className="text-gray-400">No draft for this day{view.coordinator && view.editable ? " - any change below starts one." : "."}</span>
            )}
            <span className="ml-auto flex flex-wrap gap-1.5">
              {coord && <button className={btn} disabled={busy} onClick={() => setForm({ kind: "ADD_JOB" })}><Plus size={13} /> Add job</button>}
              {canReady && <button className={primary} disabled={busy} onClick={() => post(`/api/board-drafts/${d!.id}/ready`, {}, "Sent to Ilies - he'll get an alert.")}><Send size={13} /> Ready for Ilies</button>}
            </span>
          </div>
          {d?.status === "SENT_BACK" && d.note && <p className="mt-2 text-red-200">Ilies: &ldquo;{d.note}&rdquo; - change the draft, then Ready for Ilies again.</p>}
          {!d && view.lastDecided && (
            <>
              <p className="mt-1 text-xs text-gray-400">Last draft for this day: {STATUS_TEXT[view.lastDecided.status] ?? view.lastDecided.status}{view.lastDecided.decidedBy ? ` by ${view.lastDecided.decidedBy}` : ""}{view.lastDecided.note ? ` - "${view.lastDecided.note}"` : ""}{view.lastChanges.length ? ` - ${partWord(view.lastChanges.filter((c) => c.applied).length, view.lastChanges.length)}` : ""}.</p>
              {view.lastChanges.length > 0 && (
                <ul className="mt-1 space-y-0.5 text-xs">
                  {view.lastChanges.map((c) => <li key={c.seq} className={c.applied ? "text-gray-300" : "text-gray-500 line-through"}>{c.what}{c.applied ? " (applied)" : " (not applied)"}</li>)}
                </ul>
              )}
            </>
          )}
          {view.owner && <p className="mt-1 text-xs text-gray-400">You can still change the <Link className="underline" href="/command">live board</Link> - a change there that a drafted change depends on shows up as a clash below.</p>}
        </div>

        {msg && <div className="rounded-lg border border-edge bg-panel2 p-2.5 text-sm text-gray-200">{msg}</div>}

        {form && (
          <JobForm form={form} opts={opts} busy={busy} onClose={() => setForm(null)}
            onSave={async (p) => { if (await draft(p)) setForm(null); }} />
        )}

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
          {/* The board for the day, draft laid over */}
          <div className="space-y-3">
            {view.jobs.length === 0 && <p className="text-sm text-gray-500">Nothing on the board for this day yet.</p>}
            {view.jobs.map((j) => {
              const changedTimes = j.timesSeq != null, changedBrief = j.briefSeq != null;
              return (
                <div key={j.ref} className={`rounded-xl border p-3 ${j.cancelled ? "border-red-500/40 bg-red-500/5 opacity-70" : j.added ? "border-amber-500/60 bg-amber-500/5" : "border-edge bg-panel"}`}>
                  <div className="flex flex-wrap items-center gap-2">
                    {j.shift === "NIGHT" && <Moon size={14} className="text-indigo-300" />}
                    <span className={`font-semibold ${j.cancelled ? "text-gray-400 line-through" : "text-gray-100"}`}>{j.title}</span>
                    {j.added && <span className="rounded bg-amber-500/20 px-1.5 text-[11px] text-amber-200">New job (draft)</span>}
                    {j.cancelled && <span className="rounded bg-red-500/20 px-1.5 text-[11px] text-red-200">Cancelled (draft): {j.cancelReason}</span>}
                    {j.notRunning && <span className="rounded bg-panel2 px-1.5 text-[11px] text-gray-400">Not running</span>}
                    <span className={`text-xs ${changedTimes ? "rounded bg-amber-500/20 px-1 text-amber-200" : "text-gray-400"}`}>
                      {changedTimes && <span className="line-through opacity-70">{times(j.before.startTime, j.before.endTime)}</span>}{changedTimes && " -> "}{times(j.startTime, j.endTime)}
                    </span>
                    {coord && !j.cancelled && (
                      <span className="ml-auto flex gap-1">
                        <button className={btn} disabled={busy} onClick={() => setForm({ kind: "TIMES", job: j })}>Times</button>
                        <button className={btn} disabled={busy} onClick={() => setForm({ kind: "BRIEF", job: j })}>Brief</button>
                        {!j.added && <button className={btn} disabled={busy} onClick={() => setForm({ kind: "CANCEL", job: j })}>Cancel job</button>}
                      </span>
                    )}
                  </div>
                  {(j.dayBrief || changedBrief) && (
                    <p className={`mt-1 whitespace-pre-wrap text-xs ${changedBrief ? "rounded bg-amber-500/10 p-1 text-amber-100" : "text-gray-400"}`}>{j.dayBrief || "(brief cleared)"}</p>
                  )}
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {j.crew.map((c) => (
                      <span key={c.resourceId} className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs ${c.change ? "border-amber-400 bg-amber-500/15 text-amber-100" : "border-edge bg-panel2 text-gray-200"}`}>
                        {c.name}
                        {c.role && <span className="text-gray-500">{c.role}</span>}
                        {c.change === "moved" && c.from && <span className="text-amber-300">from {c.from}</span>}
                        {c.change === "added" && <span className="text-amber-300">added</span>}
                        {coord && !j.cancelled && (
                          <>
                            <select className="ml-1 rounded border border-edge bg-panel px-1 text-[11px] text-gray-300" value="" disabled={busy}
                              onChange={(e) => e.target.value && draft({ kind: "MOVE_ASSIGNMENT", resourceId: c.resourceId, fromRef: j.ref, toRef: e.target.value })}
                              aria-label={`Move ${c.name}`}>
                              <option value="">Move to...</option>
                              {liveJobs.filter((x) => x.ref !== j.ref).map((x) => <option key={x.ref} value={x.ref}>{label(x)}</option>)}
                            </select>
                            <button className="text-gray-400 hover:text-red-300" disabled={busy} title={`Take ${c.name} off`} onClick={() => draft({ kind: "REMOVE_ASSIGNMENT", resourceId: c.resourceId, jobRef: j.ref })}><X size={13} /></button>
                          </>
                        )}
                      </span>
                    ))}
                    {j.gone.map((g) => (
                      <span key={`gone-${g.resourceId}`} className="inline-flex items-center gap-1 rounded-lg border border-dashed border-red-400/50 px-2 py-1 text-xs text-red-200/80 line-through" title={g.change === "moved" ? `Moved to ${g.to}` : "Taken off"}>
                        {g.name}{g.change === "moved" && <span className="no-underline">{" -> "}{g.to}</span>}
                      </span>
                    ))}
                    {coord && !j.cancelled && opts && (
                      <select className={input} value="" disabled={busy} aria-label={`Add to ${j.title}`}
                        onChange={(e) => e.target.value && draft({ kind: "ADD_ASSIGNMENT", jobRef: j.ref, resourceId: e.target.value })}>
                        <option value="">+ Add...</option>
                        {byType.map(([type, list]) => (
                          <optgroup key={type} label={TYPE_LABEL[type] ?? type}>
                            {list.filter((r) => !j.crew.some((c) => c.resourceId === r.id)).map((r) => <option key={r.id} value={r.id}>{r.name}{r.category ? ` (${r.category})` : ""}</option>)}
                          </optgroup>
                        ))}
                      </select>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* The changes, before -> after */}
          <div className="space-y-3">
            <div className="rounded-xl border border-edge bg-panel p-3">
              <div className="mb-2 font-semibold text-gray-100">Changes ({view.changes.length})</div>
              {view.changes.length === 0 ? <p className="text-xs text-gray-500">No changes drafted.</p> : (
                <ol className="space-y-2">
                  {view.changes.map((c) => {
                    const probs = problemFor(c.seq);
                    return (
                      <li key={c.seq} className={`rounded-lg border p-2 text-xs ${probs.length ? "border-red-500/60 bg-red-500/10" : "border-edge bg-panel2"}`}>
                        <div className="flex items-start gap-2">
                          <span className="font-mono text-gray-500">{c.seq}</span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-gray-100">{c.what}{c.applied && <span className="ml-1 text-emerald-300">(applied)</span>}</span>
                            <span className="mt-0.5 flex flex-wrap items-center gap-1 text-gray-400"><span>{c.before}</span><ArrowRight size={11} /><span className="text-gray-200">{c.after}</span></span>
                            {probs.map((p, i) => <span key={i} className="mt-1 block text-red-200">{p.text}</span>)}
                          </span>
                          {coord && view.opIds[c.seq] && (
                            <button className="text-gray-400 hover:text-red-300" disabled={busy} title="Take this change back" onClick={() => post(`/api/board-drafts/ops/${view.opIds[c.seq]}/withdraw`)}><Undo2 size={14} /></button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
              {[...view.problems.filter((p) => p.seq === 0), ...(clashes ?? view.clashes).filter((p) => p.seq === 0)].map((p, i) => <p key={i} className="mt-2 text-xs text-red-200">{p.text}</p>)}
              {view.withdrawn.length > 0 && (
                <details className="mt-2 text-xs text-gray-500">
                  <summary>Taken back ({view.withdrawn.length})</summary>
                  <ul className="mt-1 space-y-0.5">{view.withdrawn.map((w) => <li key={w.seq} className="line-through">{w.what}</li>)}</ul>
                </details>
              )}
            </div>

            {view.owner && d && <OwnerDecision draftId={d.id} date={date} today={view.today} ask={askUser} seen={seen!} busy={busy} status={d.status} stale={!!d.stale} applied={view.appliedCount} total={view.totalCount} clashCount={(clashes ?? view.clashes).length + view.problems.length} post={post} />}
          </div>
        </div>
      </div>
      {ask && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[2px]" role="dialog" aria-modal="true" aria-label="Check the day">
          <div className="w-full max-w-md rounded-2xl border border-amber-700/60 bg-canvas shadow-soft-lg">
            <div className="flex items-start gap-3 px-5 py-4">
              <CalendarClock size={20} className="mt-0.5 shrink-0 text-amber-400" />
              <div>
                <div className="text-base font-semibold text-gray-100">Check the day</div>
                <p className="mt-1 text-sm text-gray-300">{ask.text}</p>
              </div>
            </div>
            <div className="flex flex-col gap-2 border-t border-edge px-5 py-4 sm:flex-row sm:justify-end">
              <button className="rounded-lg border border-edge px-3.5 py-2 text-sm font-medium text-gray-300 hover:bg-panel2" onClick={() => { ask.resolve(false); setAsk(null); }}>{ask.no}</button>
              <button className="rounded-lg bg-amber-500 px-3.5 py-2 text-sm font-semibold text-black hover:bg-amber-400" onClick={() => { ask.resolve(true); setAsk(null); }}>{ask.yes}</button>
            </div>
          </div>
        </div>
      )}
    </PageShell>
  );
}

function OwnerDecision({ draftId, date, today, ask, seen, busy, status, stale, applied, total, clashCount, post }: {
  draftId: string; date: string; today: string; ask: AskFn; seen: { status: string; updatedAt: string }; busy: boolean; status: string; stale: boolean; applied: number; total: number; clashCount: number;
  post: (url: string, body?: Record<string, unknown>, done?: string) => Promise<boolean>;
}) {
  const [note, setNote] = useState("");
  const [mode, setMode] = useState<null | "back" | "discard">(null);
  // A draft for today (or an earlier day) asks first; the server needs ackToday too (409 DRAFT_IS_TODAY).
  const confirmIt = async () => {
    let ackToday = false;
    if (needsTodayAck(date, today)) {
      if (!(await ask(confirmTodayText(date, today, sydneyNow().minutes), "Confirm anyway", "Cancel"))) return;
      ackToday = true;
    }
    await post(`/api/board-drafts/${draftId}/confirm`, { seen, ...(ackToday ? { ackToday } : {}) }, "Confirmed - the changes are on the live board.");
  };
  return (
    <div className="rounded-xl border border-brand-500/50 bg-panel p-3">
      <div className="mb-1 font-semibold text-gray-100">Your decision</div>
      <p className={`mb-2 text-base font-bold ${date <= today ? "text-red-300" : "text-amber-200"}`}>{draftHeading(date, today)}</p>
      <p className="mb-2 text-xs text-gray-400">
        Confirm checks every change against the live board first - if any clashes, nothing is applied. Then it puts them on
        the live board in order, through the board&apos;s own checks, under your name (&ldquo;your name (coordinator&apos;s
        draft)&rdquo; in the board history). If the board changes in the moment between and one is refused part way, it stops
        there: the changes before it stay on the live board, and you carry on confirming or stop there.
      </p>
      {(status === "STOPPED" || status === "APPLYING") && applied > 0 && <p className="mb-2 text-xs text-amber-200">{partWord(applied, total)}.</p>}
      {clashCount > 0 && <p className="mb-2 text-xs text-red-200">{clashCount} change{clashCount === 1 ? "" : "s"} clash with the live board now - send it back, or fix the live board.</p>}
      {status === "STOPPED" || (status === "APPLYING" && stale) ? (
        // BD-001 / BD-003: part of it is on the live board - finish it or stop there (no send back / discard).
        <div className="flex flex-wrap gap-1.5">
          <button className={primary} disabled={busy} onClick={confirmIt}><Check size={13} /> Carry on confirming</button>
          {status === "STOPPED" && <button className={btn} disabled={busy} onClick={() => post(`/api/board-drafts/${draftId}/stop`, { seen }, `Stopped here - ${partWord(applied, total)}.`)}><X size={13} /> Stop here</button>}
        </div>
      ) : status === "APPLYING" ? (
        <p className="text-xs text-gray-400">Being confirmed...</p>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          <button className={primary} disabled={busy} onClick={confirmIt}><Check size={13} /> Confirm</button>
          <button className={btn} disabled={busy} onClick={() => setMode(mode === "back" ? null : "back")}><RotateCcw size={13} /> Send back</button>
          <button className={btn} disabled={busy} onClick={() => setMode(mode === "discard" ? null : "discard")}><Trash2 size={13} /> Discard</button>
        </div>
      )}
      {mode && status !== "STOPPED" && status !== "APPLYING" && (
        <div className="mt-2 space-y-1.5">
          <textarea className={`${input} w-full`} rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)}
            placeholder={mode === "back" ? "What should change? (Alex sees this)" : "Why (optional)"} />
          <button className={mode === "back" ? primary : btn} disabled={busy || (mode === "back" && note.trim().length < 2)}
            onClick={async () => {
              const ok = await post(`/api/board-drafts/${draftId}/${mode === "back" ? "send-back" : "discard"}`, { seen, note }, mode === "back" ? "Sent back." : "Discarded - nothing went on the board.");
              if (ok) { setMode(null); setNote(""); }
            }}>
            {mode === "back" ? "Send back with this note" : "Discard the draft"}
          </button>
        </div>
      )}
    </div>
  );
}

function JobForm({ form, opts, busy, onClose, onSave }: {
  form: { kind: "ADD_JOB" } | { kind: "CANCEL" | "TIMES" | "BRIEF"; job: DraftJob };
  opts: Options | null; busy: boolean; onClose: () => void; onSave: (p: Record<string, unknown>) => void;
}) {
  const job = "job" in form ? form.job : null;
  const [projectId, setProjectId] = useState("");
  const [shift, setShift] = useState<"DAY" | "NIGHT">("DAY");
  const [start, setStart] = useState(job?.startTime ?? "");
  const [end, setEnd] = useState(job?.endTime ?? "");
  const [text, setText] = useState(form.kind === "BRIEF" ? job?.dayBrief ?? "" : "");
  const proj = opts?.projects.find((p) => p.id === projectId);
  const usual = proj ? (shift === "NIGHT" ? [proj.nightStart, proj.nightEnd] : [proj.dayStart, proj.dayEnd]) : [null, null];
  const title = form.kind === "ADD_JOB" ? "Add a job (draft)" : form.kind === "CANCEL" ? `Cancel ${job!.title} (draft)` : form.kind === "TIMES" ? `Times for ${job!.title}` : `Day brief for ${job!.title}`;
  const save = () => {
    if (form.kind === "ADD_JOB") onSave({ kind: "ADD_JOB", projectId, shift, startTime: start || null, endTime: end || null, dayBrief: text || null });
    else if (form.kind === "CANCEL") onSave({ kind: "CANCEL_JOB", jobRef: job!.ref, reason: text });
    else if (form.kind === "TIMES") onSave({ kind: "SET_TIMES", jobRef: job!.ref, startTime: start || null, endTime: end || null });
    else onSave({ kind: "SET_BRIEF", jobRef: job!.ref, dayBrief: text || null });
  };
  return (
    <div className="rounded-xl border border-amber-500/50 bg-panel p-3 text-sm">
      <div className="mb-2 flex items-center justify-between font-semibold text-gray-100">{title}<button onClick={onClose} aria-label="Close"><X size={16} /></button></div>
      <div className="flex flex-wrap items-end gap-2">
        {form.kind === "ADD_JOB" && (
          <>
            <label className="text-xs text-gray-400">Project<br />
              <select className={input} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                <option value="">Pick...</option>
                {(opts?.projects ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}{p.jobNo ? ` (${p.jobNo})` : ""}{p.status === "INACTIVE" ? " - Inactive" : ""}</option>)}
              </select>
            </label>
            <label className="text-xs text-gray-400">Shift<br />
              <select className={input} value={shift} onChange={(e) => setShift(e.target.value === "NIGHT" ? "NIGHT" : "DAY")}><option value="DAY">Day</option><option value="NIGHT">Night</option></select>
            </label>
          </>
        )}
        {(form.kind === "ADD_JOB" || form.kind === "TIMES") && (
          <>
            <label className="text-xs text-gray-400">Start<br /><input className={`${input} w-24`} value={start} placeholder={usual[0] ?? "e.g. 7am"} onChange={(e) => setStart(e.target.value)} maxLength={16} /></label>
            <label className="text-xs text-gray-400">Finish<br /><input className={`${input} w-24`} value={end} placeholder={usual[1] ?? "e.g. 3:30pm"} onChange={(e) => setEnd(e.target.value)} maxLength={16} /></label>
          </>
        )}
        {(form.kind === "ADD_JOB" || form.kind === "BRIEF" || form.kind === "CANCEL") && (
          <label className="min-w-[16rem] flex-1 text-xs text-gray-400">{form.kind === "CANCEL" ? "Why is it cancelled?" : "Day brief"}<br />
            <textarea className={`${input} w-full`} rows={form.kind === "CANCEL" ? 1 : 3} value={text} maxLength={form.kind === "CANCEL" ? 300 : 2000} onChange={(e) => setText(e.target.value)} />
          </label>
        )}
        <button className={primary} disabled={busy || (form.kind === "ADD_JOB" && !projectId) || (form.kind === "CANCEL" && text.trim().length < 3)} onClick={save}>Add to draft</button>
      </div>
      {form.kind === "ADD_JOB" && <p className="mt-1 text-xs text-gray-500">Blank times take the project&apos;s usual hours for the shift.</p>}
    </div>
  );
}
