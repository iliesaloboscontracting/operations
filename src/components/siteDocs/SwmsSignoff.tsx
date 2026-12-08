"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Download, FileText, FileWarning, Loader2, RefreshCw, Users } from "lucide-react";
import { apiFetch, serverErrorMessage } from "@/lib/apiFetch";
import { siteDocumentsHref } from "@/lib/documentsTabs";
import { dayLabel } from "@/lib/siteDocs/signoff";

// Documents → SWMS sign-off (Ilies, 8 Dec 2026: "a tab that allows me to see whos signed the swms and who needs to").
// Every site with running jobs today and the next 7 days: the current SWMS, who is booked and hasn't signed it (soonest
// first), who has. Read only - signing happens on the supervisor's phone (Site documents → SWMS). Names only, no money.
type Need = { resourceId: string; name: string; firstDay: string; days: string[]; role: string | null; signedOlder: boolean };
type Signed = { name: string; company: string | null; role: string; at: string; runBy: string };
type Project = {
  id: string; name: string; jobNo: string | null; firstDay: string; days: string[];
  swms: { id: string; version: number | null; title: string; uploadedAt: string } | null;
  needs: Need[]; booked: number; labourHire: number; signed: Signed[];
};
type Board = { from: string; to: string; projects: Project[]; totals: { projects: number; toSign: number; noSwms: number } };

const when = (iso: string) => new Date(iso).toLocaleString("en-AU", { timeZone: "Australia/Sydney", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
// The day it was uploaded, in Sydney (a morning upload is still the previous day in UTC).
const issued = (iso: string) => new Date(iso).toLocaleDateString("en-AU", { timeZone: "Australia/Sydney", weekday: "short", day: "numeric", month: "short" }).replace(",", "");
const ROLE_LABEL: Record<string, string> = { CREW: "Crew", SUPERVISOR: "Supervisor", SUBCONTRACTOR: "Subcontractor - not signed in" };

export default function SwmsSignoff({ focusProjectId }: { focusProjectId: string | null }) {
  const [board, setBoard] = useState<Board | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    setBusy(true);
    const r = await apiFetch("/api/site-documents/signoff");
    setBusy(false);
    if (!r.ok) return setErr(await serverErrorMessage(r, "Couldn't load the SWMS sign-off list."));
    setErr(null);
    setBoard(await r.json());
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!board || !focusProjectId) return;
    // After the list has painted (an alert opens the tab on one site).
    const t = window.setTimeout(() => document.getElementById(`signoff-${focusProjectId}`)?.scrollIntoView({ block: "start" }), 50);
    return () => window.clearTimeout(t);
  }, [board, focusProjectId]);

  if (err) return <p className="text-sm text-red-300">{err}</p>;
  if (!board) return <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 size={14} className="animate-spin" /> Loading…</p>;
  const { totals } = board;
  return (
    <div className="max-w-4xl space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className={`rounded-full px-2.5 py-0.5 font-semibold ${totals.toSign ? "bg-amber-900/70 text-amber-200" : "bg-emerald-900/60 text-emerald-200"}`}>
          {totals.toSign ? `${totals.toSign} to sign` : "Everyone booked has signed"}
        </span>
        {totals.noSwms > 0 && <span className="rounded-full bg-panel2 px-2.5 py-0.5 text-gray-300">{totals.noSwms} site{totals.noSwms > 1 ? "s" : ""} with no SWMS uploaded</span>}
        <span className="text-xs text-gray-500">{totals.projects} site{totals.projects === 1 ? "" : "s"} with work {dayLabel(board.from)} – {dayLabel(board.to)}</span>
        <button onClick={load} disabled={busy} className="ml-auto inline-flex items-center gap-1 text-xs text-sky-400 hover:underline disabled:opacity-50"><RefreshCw size={11} className={busy ? "animate-spin" : ""} /> Refresh</button>
      </div>
      <p className="text-xs text-gray-500">
        People booked on the board who haven&apos;t signed the site&apos;s current SWMS. The supervisor signs them on at the pre-start (their link → Site documents → SWMS).
        Alerts go to you, that day&apos;s supervisor and the person&apos;s own link at 5pm the day before and from 6am on the day.
      </p>
      {board.projects.length === 0 && <p className="text-sm text-gray-500">No sites with work booked in the next 7 days.</p>}
      {board.projects.map((p) => (
        <section key={p.id} id={`signoff-${p.id}`} className={`rounded-xl border bg-panel p-3 ${p.id === focusProjectId ? "border-brand-500" : "border-edge"}`}>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold text-gray-100">{p.name}</h3>
            {p.jobNo && <span className="text-xs text-gray-500">{p.jobNo}</span>}
            <span className="text-xs text-gray-500">· from {dayLabel(p.firstDay)}{p.days.length > 1 ? ` (${p.days.length} days)` : ""}</span>
            {!p.swms && <a href={siteDocumentsHref(p.id)} className="ml-auto text-xs text-sky-400 hover:underline">Upload a SWMS</a>}
          </div>
          {/* The current SWMS itself - the whole method - and who has signed it (Ilies, 8 Dec 2026: "Dont just give me the
              signed page but also the whole methodology aswell"). Older versions stay on Site documents. */}
          {p.swms && (
            <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-panel2 px-3 py-2 text-xs">
              <a href={`/api/site-documents/files/${p.swms.id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-md bg-brand-600 px-2.5 py-1 font-semibold text-white hover:bg-brand-500">
                <FileText size={13} /> Open the SWMS
              </a>
              <span className="min-w-0 text-gray-300"><span className="font-semibold">v{p.swms.version} (current)</span> · {p.swms.title} · issued {issued(p.swms.uploadedAt)}</span>
              <span className="ml-auto flex gap-3">
                {p.signed.length > 0 && <a href={`/api/site-documents/files/${p.swms.id}/signed`} className="inline-flex items-center gap-1 text-sky-400 hover:underline"><Download size={11} /> Export signed SWMS</a>}
                <a href={`/site-documents/swms/${p.swms.id}`} className="text-sky-400 hover:underline">Sign-on register</a>
                <a href={siteDocumentsHref(p.id)} className="text-sky-400 hover:underline">All versions</a>
              </span>
            </div>
          )}
          {!p.swms ? (
            <p className="mt-2 flex items-center gap-1.5 text-sm text-amber-300"><FileWarning size={14} /> No SWMS uploaded - nothing for the crew to sign in the app ({p.booked} booked).</p>
          ) : p.needs.length === 0 ? (
            <p className="mt-2 flex items-center gap-1.5 text-sm text-emerald-300"><CheckCircle2 size={14} /> Everyone booked has signed v{p.swms.version}.</p>
          ) : (
            <div className="mt-2">
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-amber-300">Needs to sign ({p.needs.length})</p>
              <ul className="divide-y divide-edge rounded-lg border border-edge">
                {p.needs.map((n) => (
                  <li key={n.resourceId} className="flex flex-wrap items-center gap-2 px-3 py-1.5 text-sm">
                    <span className="text-gray-100">{n.name}</span>
                    {n.role && <span className="text-xs text-gray-500">{n.role}</span>}
                    {n.signedOlder && <span className="rounded-full bg-sky-900/60 px-2 py-0.5 text-[11px] text-sky-200">signed an older version - new one to sign</span>}
                    <span className="ml-auto text-xs text-gray-400">first on {dayLabel(n.firstDay)}{n.days.length > 1 ? ` · ${n.days.length} days` : ""}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {p.labourHire > 0 && <p className="mt-1.5 flex items-center gap-1 text-xs text-gray-500"><Users size={11} /> Plus {p.labourHire} labour hire booking{p.labourHire > 1 ? "s" : ""} - named when they sign in; sign them on at the pre-start.</p>}
          {p.swms && p.signed.length > 0 && (
            <details className="mt-2 text-sm">
              <summary className="cursor-pointer text-xs text-gray-400">Signed v{p.swms.version} ({p.signed.length})</summary>
              <ul className="mt-1 space-y-0.5 text-xs text-gray-300">
                {p.signed.map((s, i) => (
                  <li key={i}>{s.name}{s.company ? ` (${s.company})` : ""} · {ROLE_LABEL[s.role] ?? s.role} · {when(s.at)} · run by {s.runBy}</li>
                ))}
              </ul>
            </details>
          )}
        </section>
      ))}
    </div>
  );
}
