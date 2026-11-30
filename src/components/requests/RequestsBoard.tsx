"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import MessageAbout from "@/components/messages/MessageAbout";
import Link from "next/link";
import { Printer, X } from "lucide-react";
import PageShell from "@/components/PageShell";
import PushToggle from "@/components/PushToggle";
import InstallApp from "@/components/InstallApp";
import { ReminderLine, ReminderSection, RemindersStrip } from "@/components/requests/Reminders";
import { useAuth } from "@/components/AuthProvider";
import { apiFetch, serverErrorMessage } from "@/lib/apiFetch";
import { useAutoRefresh } from "@/lib/useAutoRefresh";
import { printRequests } from "@/lib/requestPrint";
import {
  PRIORITIES,
  PRIORITY_DOT,
  PRIORITY_LABEL,
  PRIORITY_TONE,
  STATUS_FOR_OFFICE,
  byPriority,
  isOverdue,
  requestNo,
  typeOf,
  whenText,
  type Priority,
} from "@/lib/requestTypes";
import type { OfficeRequestView } from "@/lib/siteRequests";
import ProposeChange from "@/components/changes/ProposeChange";
import OffHireDialog from "@/components/hire/OffHireDialog";
import { isWithYard, sendToYardError } from "@/lib/yard/rules";
import { mayAllocate } from "@/lib/yard/collect";
import CollectorAllocate from "@/components/yard/CollectorAllocate";
import OfficeClose from "@/components/yard/OfficeClose";

// Site requests (21 Oct 2026): what supervisors have asked for from their
// link, in columns by where each one is up to. Only Ilies (Admin) decides -
// approve onto Alex's to-do, do it himself, ask the supervisor, or decline.
// Managers can look but not decide. No rates or costs on requests.
// The same board, scope "office" (/office-requests, 25 Oct 2026, Ilies:
// separate from site requests), lists the queries and actions to and from
// the directors and accounts (OFFICE_KINDS) - never on the site board.
export type RequestScope = "site" | "office";
const SCOPE_TEXT: Record<RequestScope, { path: string; title: string; subtitle: string; waiting: string; waitingHint: string; doingHint: string; print: string }> = {
  site: { path: "/requests", title: "Requests", subtitle: "What supervisors have asked for from their site link. You decide; approved ones go on Alex's to-do list.", waiting: "Waiting on site", waitingHint: "You asked the supervisor", doingHint: "With Alex, or you", print: "Open site requests" },
  office: { path: "/office-requests", title: "Directors & accounts", subtitle: "Questions and actions to and from Nick, Yoel and accounts - kept apart from site requests.", waiting: "Waiting on them", waitingHint: "You asked for more", doingHint: "With the person asked, or you", print: "Open directors & accounts requests" },
};

type Data = { requests: OfficeRequestView[]; assignees: { id: string; name: string }[] };

const COLUMNS: { key: string; title: string; hint: string; statuses: string[] }[] = [
  { key: "decide", title: "To decide", hint: "New, seen, sent back, or a query answered", statuses: ["SENT", "SEEN", "CANT_DO", "ANSWERED"] },
  { key: "waiting", title: "Waiting on site", hint: "You asked the supervisor", statuses: ["NEEDS_INFO"] },
  { key: "doing", title: "Being actioned", hint: "With Alex, or you", statuses: ["TODO", "ACTIONING", "MINE"] },
  // Yard jobs (Ilies, 4 Nov 2026): the yard is getting it ready, or it's ready to collect - or (yard collections,
  // 30 Nov 2026) the person the owner allocated has picked it up and it's on the way to site.
  { key: "yard", title: "With the yard", hint: "Getting it ready, ready to collect, or on the way", statuses: ["YARD", "READY", "ON_THE_WAY"] },
  { key: "closed", title: "Closed - last 14 days", hint: "Done, declined, cancelled", statuses: ["DONE", "DECLINED", "CANCELLED"] },
];
const statusesOf = (key: string) => COLUMNS.find((c) => c.key === key)!.statuses;
// How each history step reads (the rest: the action name in plain words).
const EVENT_TEXT: Record<string, string> = {
  SENT_TO_YARD: "sent to the yard", PULLED_BACK: "pulled back from the yard", YARD_ON_IT: "yard on it",
  YARD_READY: "ready for collection", COLLECTED: "collected",
  ALLOCATED: "collection allocated", UNALLOCATED: "collection allocation taken off", DELIVERED: "delivered", DELIVERED_OFFICE: "closed from the office as delivered", // 30 Nov 2026
};

const input =
  "w-full rounded-lg border border-edge bg-panel2 px-3 py-2 text-sm text-gray-200 placeholder:text-gray-500 focus:outline-none focus:ring-2 focus:ring-brand-500/40 focus:border-brand-500";

const localInput = (iso: string) => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

// Where in Operations the follow-up usually happens.
const FOLLOW_UP: Record<string, { href: string; label: string }> = {
  LABOUR: { href: "/command", label: "Allocations" },
  TRUCK: { href: "/command", label: "Allocations" },
  HIRE: { href: "/hire", label: "Hire" },
  OFF_HIRE: { href: "/hire", label: "Hire" },
  HIRE_MISMATCH: { href: "/hire", label: "Hire" },
  HIRE_EXTEND: { href: "/hire", label: "Hire" },
  TOOLS: { href: "/tools", label: "Tools" },
};

function Stat({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <div className="rounded-lg border border-edge bg-panel px-2.5 py-1.5 sm:px-4 sm:py-2">
      <div className="text-[9px] uppercase leading-tight tracking-wider text-gray-500 sm:text-[10px] sm:tracking-widest">{label}</div>
      <div className={`text-xl font-bold sm:text-2xl ${value ? tone || "text-gray-100" : "text-gray-500"}`}>{value}</div>
    </div>
  );
}

export default function RequestsBoard({ scope }: { scope: RequestScope }) {
  const text = SCOPE_TEXT[scope];
  const { canEdit, isAdmin, loading } = useAuth();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [showClosed, setShowClosed] = useState(false); // phones: closed ones folded away

  const load = useCallback(async () => {
    const res = await apiFetch(`/api/requests?scope=${scope}`).catch(() => null);
    if (!res?.ok) return setError(res ? await serverErrorMessage(res, "Couldn't load requests.") : "Couldn't load requests.");
    setError(null);
    setData(await res.json());
  }, [scope]);
  useEffect(() => {
    if (canEdit) load();
  }, [canEdit, load]);
  useAutoRefresh(load, 15_000);

  // Tapping a phone alert opens /requests?open=<id> - show that request.
  const [wanted, setWanted] = useState<string | null>(null);
  useEffect(() => setWanted(new URLSearchParams(window.location.search).get("open")), []);
  useEffect(() => {
    const r = wanted && data?.requests.find((x) => x.id === wanted);
    if (r) {
      setWanted(null);
      window.history.replaceState(null, "", text.path);
      open(r);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, data]);

  const replace = (r: OfficeRequestView) => {
    setData((d) => (d ? { ...d, requests: d.requests.map((x) => (x.id === r.id ? r : x)) } : d));
    window.dispatchEvent(new Event("requests-changed")); // menu badge
  };

  // Opening a new one marks it seen - the supervisor sees "Seen by the office".
  async function open(r: OfficeRequestView) {
    setOpenId(r.id);
    if (isAdmin && r.status === "SENT") {
      const res = await apiFetch(`/api/requests/${r.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "SEEN" }) });
      if (res.ok) replace((await res.json()).request);
    }
  }

  if (loading) return <PageShell title={text.title}><p className="text-sm text-gray-500">Loading…</p></PageShell>;
  if (!canEdit) return <PageShell title={text.title}><p className="text-sm text-gray-400">Requests are for managers.</p></PageShell>;

  const all = data?.requests ?? [];
  const openRows = all.filter((r) => !statusesOf("closed").includes(r.status));
  const current = all.find((r) => r.id === openId) ?? null;
  const withAlex = openRows.filter((r) => r.status === "TODO" || r.status === "ACTIONING" || (r.status === "NEEDS_INFO" && !!r.assigneeName));

  return (
    <PageShell
      title={text.title}
      subtitle={text.subtitle}
      actions={
        <div className="flex flex-wrap items-start gap-2">
          {isAdmin && <PushToggle />}
          {scope === "site" && <Link href="/yard" className="rounded-lg border border-edge px-3 py-2 text-sm text-gray-300 hover:bg-panel2">Yard jobs</Link>}
          <button onClick={() => printRequests(text.print,[...openRows].sort(byPriority))} className="hidden items-center md:flex gap-1.5 rounded-lg border border-edge px-3 py-2 text-sm text-gray-300 hover:bg-panel2">
            <Printer size={15} /> Print open
          </button>
          <button
            onClick={() => printRequests(`To-do - ${withAlex[0]?.assigneeName ?? "Alex"}`, [...withAlex].sort(byPriority))}
            disabled={!withAlex.length}
            className="hidden items-center md:flex gap-1.5 rounded-lg border border-edge px-3 py-2 text-sm text-gray-300 hover:bg-panel2 disabled:opacity-40"
          >
            <Printer size={15} /> Print to-do list
          </button>
        </div>
      }
    >
      <InstallApp appName="Lobos Ops" />
      {error && <p className="mb-3 text-sm text-red-400">{error}</p>}
      <div className="mb-4 grid grid-cols-4 gap-2 sm:flex sm:flex-wrap">
        <Stat label="To decide" value={all.filter((r) => statusesOf("decide").includes(r.status)).length} tone="text-brand-300" />
        <Stat label="Urgent open" value={openRows.filter((r) => r.priority === "URGENT").length} tone="text-red-400" />
        <Stat label="Overdue" value={openRows.filter(isOverdue).length} tone="text-red-400" />
        <Stat label="On to-do lists" value={withAlex.length} />
        {scope === "site" && <Stat label="With the yard" value={all.filter((r) => statusesOf("yard").includes(r.status)).length} />}
        {/* A ready job with something missing: someone has to buy it - the Admins were alerted (4 Nov 2026). */}
        {scope === "site" && <Stat label="Yard: missing" value={all.filter((r) => r.status === "READY" && !!r.readyNote).length} tone="text-amber-300" />}
      </div>
      {data && <RemindersStrip rows={all} onOpen={open} />}
      {!data ? (
        <p className="text-sm text-gray-500">Loading…</p>
      ) : (
        <div className="flex flex-col gap-3 pb-3 md:flex-row md:overflow-x-auto">
          {COLUMNS.filter((c) => scope === "site" || c.key !== "yard").map((c) => {
            const rows = all.filter((r) => c.statuses.includes(r.status));
            if (c.key !== "closed") rows.sort(byPriority);
            return (
              <div
                key={c.key}
                className={`w-full rounded-xl border border-edge bg-panel/60 p-2 md:w-80 md:shrink-0 ${!rows.length && c.key !== "decide" ? "hidden md:block" : ""}`}
              >
                <div className="mb-2 px-1">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold text-gray-100">{c.key === "waiting" ? text.waiting : c.title}</span>
                    {c.key === "closed" ? (
                      <>
                        <button onClick={() => setShowClosed((s) => !s)} className="text-xs text-gray-400 underline md:hidden">
                          {showClosed ? "Hide" : `Show ${rows.length}`}
                        </button>
                        <span className="hidden text-xs text-gray-500 md:inline">{rows.length}</span>
                      </>
                    ) : (
                      <span className="text-xs text-gray-500">{rows.length}</span>
                    )}
                  </div>
                  <div className="text-[11px] text-gray-500">{c.key === "waiting" ? text.waitingHint : c.key === "doing" ? text.doingHint : c.hint}</div>
                </div>
                <div className={`space-y-2 ${c.key === "closed" && !showClosed ? "hidden md:block" : ""}`}>
                  {rows.map((r) => <Card key={r.id} r={r} onOpen={() => open(r)} />)}
                  {!rows.length && <div className="px-1 py-4 text-center text-xs text-gray-600">Nothing here</div>}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {current && data && (
        <Detail r={current} assignees={data.assignees} isAdmin={isAdmin} onClose={() => setOpenId(null)} onSaved={replace} />
      )}
    </PageShell>
  );
}

function Card({ r, onOpen }: { r: OfficeRequestView; onOpen: () => void }) {
  const late = isOverdue(r);
  const isNew = r.status === "SENT";
  return (
    <button onClick={onOpen} className={`w-full rounded-lg border bg-panel2 p-2.5 text-left hover:border-brand-500/60 ${isNew ? "border-brand-500/70" : "border-edge"}`}>
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className={`rounded border px-1.5 py-0.5 text-[11px] font-semibold ${PRIORITY_TONE[r.priority]}`}>{PRIORITY_DOT[r.priority]} {PRIORITY_LABEL[r.priority]}</span>
        <span className="text-[11px] text-gray-500">{isNew ? <b className="text-brand-300">NEW</b> : STATUS_FOR_OFFICE[r.status]}{(r.status === "TODO" || r.status === "ACTIONING") && r.assigneeName ? ` ${r.assigneeName}` : ""}</span>
      </div>
      <div className="text-sm font-semibold text-gray-100">{r.summary}</div>
      <div className="truncate text-xs text-gray-400">{r.site} · {r.requestedBy}</div>
      <div className={`text-xs ${late ? "font-semibold text-red-400" : "text-gray-500"}`}>
        {late ? "Overdue - " : "By "}{whenText(r.neededBy)}{r.hasPhoto ? " · 📷" : ""}
      </div>
      {r.status === "CANT_DO" && r.outcome && <div className="mt-1 text-xs text-amber-300">Can&apos;t do: {r.outcome}</div>}
      {(r.status === "TODO" || r.status === "ACTIONING") && r.update && <div className="mt-1 truncate text-xs text-emerald-300">{r.update.by}: {r.update.note}</div>}
      {r.status === "NEEDS_INFO" && r.askedBy && r.askedBy !== "You" && <div className="mt-1 truncate text-xs text-amber-300">{r.askedBy} asked the supervisor</div>}
      {r.status === "SEEN" && r.answer && <div className="mt-1 text-xs text-sky-300">Answered: {r.answer}</div>}
      {r.status === "READY" && <div className="mt-1 text-xs text-emerald-300">Ready{r.readyBy ? ` - ${r.readyBy}` : ""}{r.hasReadyPhoto ? " · 📷" : ""}</div>}
      {(r.status === "READY" || r.status === "ON_THE_WAY") && r.collectorName && <div className="mt-1 truncate text-xs text-sky-300">{r.status === "ON_THE_WAY" ? "On the way" : "Allocated to"} {r.collectorName}</div>}
      {r.status === "READY" && r.readyNote && <div className="mt-1 truncate text-xs font-semibold text-amber-300">Missing: {r.readyNote}</div>}
      <ReminderLine r={r} />
    </button>
  );
}

type Action = "APPROVE" | "MINE" | "ASK" | "DECLINE" | "DONE" | "SEND_TO_YARD" | "PULL_BACK";

function Detail({
  r,
  assignees,
  isAdmin,
  onClose,
  onSaved,
}: {
  r: OfficeRequestView;
  assignees: { id: string; name: string }[];
  isAdmin: boolean;
  onClose: () => void;
  onSaved: (r: OfficeRequestView) => void;
}) {
  const [action, setAction] = useState<Action | null>(null);
  const [text, setText] = useState("");
  const [assigneeId, setAssigneeId] = useState(r.assigneeId ?? assignees[0]?.id ?? "");
  const [priority, setPriority] = useState<Priority>(r.priority);
  const [neededBy, setNeededBy] = useState(localInput(r.neededBy));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showPhoto, setShowPhoto] = useState(false);
  const [proposing, setProposing] = useState(false);
  const [changeFlash, setChangeFlash] = useState<string | null>(null);
  const [offHiring, setOffHiring] = useState(false);
  const closed =["DONE", "DECLINED", "CANCELLED"].includes(r.status);
  const type = typeOf(r.kind);
  const follow = FOLLOW_UP[r.kind];
  // A query (Phase 2): one question to one person - close it, ask a follow-up, or decline.
  const isQuery = r.kind === "QUERY";

  useEffect(() => {
    setAction(null);
    setText("");
    setError(null);
    setShowPhoto(false);
    setProposing(false);
    setChangeFlash(null);
  }, [r.id]);

  async function send(body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch(`/api/requests/${r.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error(await serverErrorMessage(res, "Couldn't save."));
      onSaved((await res.json()).request);
      setAction(null);
      setText("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function submit() {
    if (action === "APPROVE") return send({ action, assigneeId, note: text, priority, neededBy: new Date(neededBy).toISOString() });
    if (action === "MINE") return send({ action, note: text });
    if (action === "ASK") return send({ action, question: text });
    if (action === "DECLINE") return send({ action, reason: text });
    if (action === "DONE") return send({ action, outcome: text });
    if (action === "SEND_TO_YARD" || action === "PULL_BACK") return send({ action, note: text });
  }
  // Yard jobs (Ilies, 4 Nov 2026): any open site request can go to the yard; one with the yard
  // can be pulled back, declined, or marked collected once it's ready.
  const withYard = isWithYard(r.status);
  const canSendToYard = !sendToYardError(r);
  const [showReady, setShowReady] = useState<"ready" | "collected" | "delivered" | null>(null);
  useEffect(() => setShowReady(null), [r.id]);
  // Yard collections (30 Nov 2026): only the owner allocates who brings a ready one to site (the server checks too).
  const { user } = useAuth();
  const owner = mayAllocate(user);
  const onTheWay = r.status === "ON_THE_WAY";
  const kindWord = r.collectorKind === "DRIVER" ? "driver" : r.collectorKind === "SUPERVISOR" ? "supervisor" : null;

  const PROMPT: Record<Action, { label: string; placeholder: string; button: string }> = isQuery ? {
    APPROVE: { label: "", placeholder: "", button: "" },
    MINE: { label: "", placeholder: "", button: "" },
    ASK: { label: `Follow-up question for ${r.assigneeName ?? "them"}`, placeholder: "e.g. Which revision of the quote is that from?", button: "Ask follow-up" },
    DECLINE: { label: "Why it's being closed without an answer", placeholder: "e.g. Found it in the contract folder", button: "Decline" },
    DONE: { label: "Closing note - closing never changes a record", placeholder: "e.g. Thanks - I'll propose the contract value change", button: "Close query" },
    SEND_TO_YARD: { label: "", placeholder: "", button: "" },
    PULL_BACK: { label: "", placeholder: "", button: "" },
  } : {
    SEND_TO_YARD: { label: "Note for the yard (optional) - the yard and supervisor see no prices", placeholder: "e.g. Take the 9in from the Vaucluse box", button: "Send to the yard" },
    PULL_BACK: { label: "Why (optional)", placeholder: "e.g. Ordering it from Coates instead", button: "Pull back from the yard" },
    APPROVE: { label: "Note for them (optional)", placeholder: "e.g. Use Coates, PO 1234. Call Sam on site.", button: `Send to ${assignees.find((a) => a.id === assigneeId)?.name ?? "them"}` },
    MINE: { label: "Note (optional)", placeholder: "e.g. Calling Hire Express", button: "I'll do it" },
    ASK: { label: "Question for the supervisor", placeholder: "e.g. How many days do you need it for?", button: "Ask" },
    DECLINE: { label: "Reason - the supervisor sees this", placeholder: "e.g. Use the one at Vaucluse - it's free Thursday", button: "Decline" },
    DONE: { label: "What was done - the supervisor sees this", placeholder: "e.g. Booked Hire Express, arriving 7am Thu", button: "Mark done" },
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/50" onClick={onClose}>
      <div className="h-full w-full max-w-md overflow-y-auto border-l border-edge bg-panel p-4 shadow-xl sm:p-5" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-start justify-between gap-2">
          <div>
            <div className="text-xs text-gray-500">{requestNo(r.number)} · {type?.label ?? r.kind}</div>
            <MessageAbout type="SITE_REQUEST" subjectKey={r.id} label={requestNo(r.number)} />
            <h2 className="text-lg font-semibold text-gray-100">{r.summary}</h2>
          </div>
          <button onClick={onClose} className="rounded p-1 text-gray-400 hover:bg-panel2" aria-label="Close"><X size={18} /></button>
        </div>

        <div className="mb-3 flex flex-wrap items-center gap-2">
          <span className={`rounded border px-2 py-0.5 text-xs font-semibold ${PRIORITY_TONE[r.priority]}`}>{PRIORITY_DOT[r.priority]} {PRIORITY_LABEL[r.priority]}</span>
          <span className="rounded bg-panel2 px-2 py-0.5 text-xs text-gray-300">{STATUS_FOR_OFFICE[r.status]}{(r.status === "TODO" || r.status === "ACTIONING") && r.assigneeName ? ` ${r.assigneeName}` : ""}</span>
          {isOverdue(r) && <span className="rounded bg-red-500/15 px-2 py-0.5 text-xs font-semibold text-red-300">Overdue</span>}
        </div>

        <dl className="mb-3 grid grid-cols-[110px_1fr] gap-x-2 gap-y-1 text-sm">
          <dt className="text-gray-500">Site</dt><dd className="text-gray-200">{r.site}</dd>
          <dt className="text-gray-500">Requested by</dt><dd className="text-gray-200">{r.requestedBy}</dd>
          <dt className="text-gray-500">Sent</dt><dd className="text-gray-200">{whenText(r.createdAt)}</dd>
          <dt className="text-gray-500">Needed by</dt><dd className="text-gray-200">{whenText(r.neededBy)}</dd>
          {type?.fields.map((f) =>
            r.details[f.key] ? (
              <Fragment key={f.key}><dt className="text-gray-500">{f.label}</dt><dd className="text-gray-200">{r.details[f.key]}</dd></Fragment>
            ) : null,
          )}
        </dl>
        {r.note && <p className="mb-2 rounded-lg bg-panel2 px-3 py-2 text-sm text-gray-300">Supervisor: “{r.note}”</p>}
        {r.question && <p className="mb-1 text-sm text-amber-300">{r.askedBy && r.askedBy !== "You" ? `${r.askedBy} asked` : "You asked"}: {r.question}</p>}
        {r.update && <p className="mb-2 text-sm text-emerald-300">Latest update ({r.update.by}, {whenText(r.update.at)}): {r.update.note}</p>}
        {r.answer && <p className="mb-2 text-sm text-sky-300">Answer{isQuery && r.assigneeName ? ` from ${r.assigneeName}` : ""}: {r.answer}</p>}
        {isQuery && r.office?.hasAnswerFile && <a href={`/api/queries/${r.id}/file`} target="_blank" rel="noreferrer" className="mb-2 inline-block text-sm text-gray-300 underline">Open the attached file</a>}
        {isQuery && r.status === "ANSWERED" && (
          <p className="mb-2 rounded-lg bg-panel2 px-3 py-2 text-xs text-gray-400">If the answer means a record should change (a contract value, a job or quote number), propose the change below - someone else approves it on Approvals. Closing this query changes nothing by itself.</p>
        )}
        {/* Controlled changes (LCI phase 4): from an answered query, or a "still needed" hire request. */}
        {((isQuery && r.answer) || r.kind === "HIRE_EXTEND") && (
          <button onClick={() => setProposing(true)} className="mb-3 rounded-lg border border-edge px-3 py-2 text-sm text-gray-200 hover:bg-panel2">
            {isQuery ? "Propose a change from this answer" : "Propose new off-hire date"}
          </button>
        )}
        {/* An off-hire (5 Nov 2026): one tap after ringing the supplier - stops the cost, closes this request. */}
        {isAdmin && r.kind === "OFF_HIRE" && !closed && !withYard && "hireResourceId" in r && r.hireResourceId && (
          <button onClick={() => setOffHiring(true)} className="mb-3 rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-500">
            Off-hired (supplier called)
          </button>
        )}
        {offHiring && "hireResourceId" in r && r.hireResourceId && (
          <OffHireDialog
            item={{ id: r.hireResourceId, name: r.details.item ?? r.summary, supplier: r.details.supplier ?? null }}
            onClose={() => setOffHiring(false)}
            onDone={(m) => {
              setOffHiring(false);
              setChangeFlash(m);
              void send({ action: "SEEN" }); // re-reads the request, now closed
            }}
          />
        )}
        {changeFlash && <p className="mb-3 text-sm text-emerald-300">{changeFlash}</p>}
        {proposing && (
          <ProposeChange kinds={isQuery ? ["PROJECT_CONTRACT_VALUE", "PROJECT_JOB_NO", "PROJECT_QUOTE_NO"] : ["HIRE_OFF_HIRE_DATE"]} fromRequestId={r.id}
            sourceNote={`${requestNo(r.number)} - ${r.summary}`} onClose={() => setProposing(false)} onDone={(m) => { setChangeFlash(m); setProposing(false); }} />
        )}
        {r.officeNote && <p className="mb-2 text-sm text-brand-200">Your note: {r.officeNote}</p>}
        {r.outcome && <p className={`mb-2 text-sm ${r.status === "CANT_DO" ? "text-amber-300" : "text-emerald-300"}`}>{r.status === "CANT_DO" ? "Can't do: " : "Outcome: "}{r.outcome}</p>}
        {r.declineReason && r.status === "DECLINED" && <p className="mb-2 text-sm text-red-300">Declined: {r.declineReason}</p>}
        {r.yardAt && (
          <div className="mb-3 rounded-lg border border-edge bg-panel2 px-3 py-2 text-sm">
            <div className="text-sky-300">Sent to the yard {whenText(r.yardAt)}{r.yardBy ? ` by ${r.yardBy}` : ""}{withYard ? "" : " (earlier)"}</div>
            {r.readyAt && <div className="text-emerald-300">Ready {whenText(r.readyAt)}{r.readyBy ? ` - ${r.readyBy}` : ""}</div>}
            {r.readyNote && <div className="font-semibold text-amber-300">Missing / to buy elsewhere: {r.readyNote}</div>}
            {/* Yard collections (30 Nov 2026): who the owner allocated, collected, delivered - and their photos. */}
            {r.collectorName && <div className="text-sky-300">Allocated to {r.collectorName}{kindWord ? ` (${kindWord})` : ""}{r.allocatedAt ? ` · ${whenText(r.allocatedAt)}` : ""}{r.allocatedBy ? ` by ${r.allocatedBy}` : ""}</div>}
            {r.collectedAt && <div className="text-gray-300">Collected {whenText(r.collectedAt)}{r.collectedBy ? ` - ${r.collectedBy}` : ""}{onTheWay ? " · on the way to site" : ""}</div>}
            {r.deliveredAt && <div className="text-emerald-300">Delivered {whenText(r.deliveredAt)}{r.deliveredBy ? ` - ${r.deliveredBy}` : ""}</div>}
            {r.deliveredNote && <div className="text-gray-300">“{r.deliveredNote}”</div>}
            <div className="flex flex-wrap gap-3">
              {r.hasReadyPhoto && <button onClick={() => setShowReady((s) => (s === "ready" ? null : "ready"))} className="text-gray-300 underline">{showReady === "ready" ? "Hide the yard's photo" : "The yard's photo"}</button>}
              {r.hasCollectedPhoto && <button onClick={() => setShowReady((s) => (s === "collected" ? null : "collected"))} className="text-gray-300 underline">{showReady === "collected" ? "Hide photo" : "Collected photo"}</button>}
              {r.hasDeliveredPhoto && <button onClick={() => setShowReady((s) => (s === "delivered" ? null : "delivered"))} className="text-gray-300 underline">{showReady === "delivered" ? "Hide photo" : "Delivered photo"}</button>}
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {showReady && <img src={`/api/requests/${r.id}/photo?which=${showReady}`} alt="" className="mt-2 max-h-80 w-full rounded-lg object-contain" />}
            {owner && r.status === "READY" && (
              <div className="mt-2">
                <CollectorAllocate requestId={r.id} allocatedTo={r.collectorName} onSaved={() => void send({ action: "SEEN" })} />
              </div>
            )}
          </div>
        )}

        <div className="mb-4 flex flex-wrap gap-3 text-sm">
          {r.hasPhoto && <button onClick={() => setShowPhoto((s) => !s)} className="text-gray-300 underline">{showPhoto ? "Hide photo" : "Photo"}</button>}
          {follow && <Link href={follow.href} className="text-gray-300 underline">Open {follow.label}</Link>}
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {showPhoto && <img src={`/api/requests/${r.id}/photo`} alt="" className="mb-4 max-h-80 w-full rounded-lg object-contain" />}

        <ReminderSection key={`${r.id}-${r.remindAt}-${r.aiSuggestedAt}`} r={r} isAdmin={isAdmin} onSaved={onSaved} />

        {isAdmin ? (
          closed ? (
            r.collectedAt ? null : (
              <button disabled={busy} onClick={() => send({ action: "REOPEN" })} className="mb-4 rounded-lg border border-edge px-3 py-2 text-sm text-gray-300 hover:bg-panel2">Reopen</button>
            )
          ) : onTheWay ? (
            <div className="mb-4 rounded-lg border border-edge bg-panel2 px-3 py-2 text-sm text-gray-400">
              On the way to site - {r.collectorName ?? "the collector"} marks it delivered with a photo.{" "}
              <Link href={`/yard?open=${r.id}`} className="text-gray-300 underline">Open on the yard list</Link>
              {/* YC-001: the owner only - one stuck on the way, closed with a reason. */}
              {owner && <div className="mt-2"><OfficeClose requestId={r.id} onSaved={() => void send({ action: "SEEN" })} /></div>}
            </div>
          ) : !action && isQuery ? (
            <div className="mb-4 grid grid-cols-2 gap-2 [&>button]:py-3 sm:[&>button]:py-2">
              <button onClick={() => setAction("DONE")} className="col-span-2 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white">Close query</button>
              <button onClick={() => setAction("ASK")} className="rounded-lg border border-edge px-3 py-2 text-sm text-gray-200 hover:bg-panel2">Ask a follow-up</button>
              <button onClick={() => setAction("DECLINE")} className="rounded-lg border border-red-500/40 px-3 py-2 text-sm text-red-300 hover:bg-red-500/10">Decline</button>
            </div>
          ) : !action && withYard ? (
            <div className="mb-4 grid grid-cols-2 gap-2 [&>button]:py-3 sm:[&>button]:py-2">
              {r.status === "READY" && !r.collectorName && (
                <button disabled={busy} onClick={() => send({ action: "COLLECTED" })} className="col-span-2 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white">Collected</button>
              )}
              <button onClick={() => setAction("PULL_BACK")} className="rounded-lg border border-edge px-3 py-2 text-sm text-gray-200 hover:bg-panel2">Pull back from the yard</button>
              <button onClick={() => setAction("DECLINE")} className="rounded-lg border border-red-500/40 px-3 py-2 text-sm text-red-300 hover:bg-red-500/10">Decline</button>
              <Link href={`/yard?open=${r.id}`} className="col-span-2 text-center text-sm text-gray-300 underline">Open on the yard list</Link>
            </div>
          ) : !action ? (
            <div className="mb-4 grid grid-cols-2 gap-2 [&>button]:py-3 sm:[&>button]:py-2">
              {canSendToYard && (
                <button onClick={() => setAction("SEND_TO_YARD")} className="col-span-2 rounded-lg border border-sky-500/50 px-3 py-2 text-sm font-semibold text-sky-200 hover:bg-sky-500/10">Send to yard</button>
              )}
              <button onClick={() => setAction("APPROVE")} disabled={!assignees.length} className="rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-40">
                {r.status === "TODO" || r.status === "ACTIONING" ? "Change / re-send" : `Approve → ${assignees[0]?.name.split(" ")[0] ?? "to-do"}`}
              </button>
              <button onClick={() => setAction("MINE")} className="rounded-lg border border-edge px-3 py-2 text-sm text-gray-200 hover:bg-panel2">I&apos;ll do it</button>
              <button onClick={() => setAction("ASK")} className="rounded-lg border border-edge px-3 py-2 text-sm text-gray-200 hover:bg-panel2">Ask supervisor</button>
              <button onClick={() => setAction("DECLINE")} className="rounded-lg border border-red-500/40 px-3 py-2 text-sm text-red-300 hover:bg-red-500/10">Decline</button>
              {(r.status === "MINE" || r.status === "TODO" || r.status === "ACTIONING") && (
                <button onClick={() => setAction("DONE")} className="col-span-2 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white">Mark done</button>
              )}
            </div>
          ) : (
            <div className="mb-4 space-y-2 rounded-lg border border-edge bg-panel2 p-3">
              {action === "APPROVE" && (
                <>
                  <label className="block text-sm">
                    <span className="mb-1 block text-gray-400">Who&apos;s doing it</span>
                    <select className={input} value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}>
                      {assignees.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                    </select>
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block text-sm">
                      <span className="mb-1 block text-gray-400">Priority</span>
                      <select className={input} value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
                        {PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
                      </select>
                    </label>
                    <label className="block text-sm">
                      <span className="mb-1 block text-gray-400">Do by</span>
                      <input type="datetime-local" className={input} value={neededBy} onChange={(e) => setNeededBy(e.target.value)} />
                    </label>
                  </div>
                </>
              )}
              <label className="block text-sm">
                <span className="mb-1 block text-gray-400">{PROMPT[action].label}</span>
                <textarea className={input} rows={2} autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={PROMPT[action].placeholder} />
              </label>
              {error && <p className="text-sm text-red-400">{error}</p>}
              <div className="flex gap-2">
                <button onClick={submit} disabled={busy} className="flex-1 rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">{PROMPT[action].button}</button>
                <button onClick={() => setAction(null)} className="rounded-lg border border-edge px-3 py-2 text-sm text-gray-400">Back</button>
              </div>
            </div>
          )
        ) : (
          <p className="mb-4 text-xs text-gray-500">Only Ilies decides on requests.</p>
        )}
        {error && !action && <p className="mb-3 text-sm text-red-400">{error}</p>}

        <h3 className="mb-1 text-xs font-semibold uppercase tracking-widest text-gray-500">History</h3>
        <ol className="space-y-1 text-xs text-gray-400">
          {r.events.map((e, i) => (
            <li key={i}><span className="text-gray-500">{whenText(e.at)}</span> · {e.by} · {EVENT_TEXT[e.action] ?? e.action.replace(/_/g, " ").toLowerCase()}{e.note ? ` - ${e.note}` : ""}</li>
          ))}
        </ol>
      </div>
    </div>
  );
}
