"use client";

// Incident reports (Ilies approved 25 Nov 2026) - the owner's /incidents and the directors' /directors/incidents share
// these. The owner and DIRECTOR logins only (the API checks: guardIncidents). List (newest first, with the follow-up
// status), and one report laid out to print on A4, with its follow-up notes (append-only: Investigation note / Action
// taken / Closed / Reopened). The report itself is never changed. Health details stay here - never an AI, never a push.
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Copy, FileText, PenLine, Printer, Upload } from "lucide-react";
import QrCode from "@/components/QrCode";
import { useAuth } from "@/components/AuthProvider";
import { apiFetch, serverErrorMessage } from "@/lib/apiFetch";
import { isOwner } from "@/lib/owner";
import { PRINT_CSS } from "@/lib/siteDocs/browser";
import { EVENT_KINDS, EVENT_LABEL, SAFEWORK_PROMPT } from "@/lib/siteDocs/rules";
import type { IncidentDetailDTO, IncidentRowDTO } from "@/lib/siteDocs/incidents";
import type { IncidentFileDTO } from "@/lib/siteDocs/incidentFiles";
import type { SignRequestDTO } from "@/lib/siteDocs/incidentSign";

const TONE: Record<string, string> = { OPEN: "bg-red-500/15 text-red-300", INVESTIGATING: "bg-amber-500/15 text-amber-300", CLOSED: "bg-emerald-500/15 text-emerald-300" };
const when = (iso: string) => new Date(iso).toLocaleString("en-AU", { timeZone: "Australia/Sydney", day: "2-digit", month: "2-digit", year: "numeric", hour: "numeric", minute: "2-digit" });
const th = "border border-gray-400 bg-gray-100 px-2 py-1 text-left text-[11px] font-semibold uppercase tracking-wide text-gray-700 w-44";
const td = "border border-gray-400 px-2 py-1.5 align-top text-sm text-gray-900 whitespace-pre-wrap";

export function useIncidentAccess() {
  const { user, loading } = useAuth();
  return { loading, ok: !!user && (user.role === "DIRECTOR" || isOwner(user.email)) };
}
const NO = <p className="p-6 text-sm text-gray-500">Incident reports are for the owner and the directors only.</p>;

export function IncidentList({ base }: { base: string }) {
  const { loading, ok } = useIncidentAccess();
  const [rows, setRows] = useState<IncidentRowDTO[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!ok) return;
    apiFetch("/api/directors/incidents").then(async (r) => (r.ok ? setRows((await r.json()).rows) : setError(await serverErrorMessage(r, "Couldn't load the reports."))));
  }, [ok]);
  if (loading) return <p className="p-6 text-sm text-gray-500">Loading...</p>;
  if (!ok) return NO;
  return (
    <div className="h-full overflow-y-auto px-6 py-6 lg:px-8">
      <h1 className="text-2xl font-semibold tracking-tight text-gray-100">Incident reports</h1>
      <p className="mb-4 mt-0.5 text-sm text-gray-500">Sent from the supervisors&apos; links. Only the owner and the directors see them.</p>
      {error && <p className="mb-3 text-sm text-red-400">{error}</p>}
      {!rows ? <p className="text-sm text-gray-500">Loading...</p> : rows.length === 0 ? <div className="rounded-xl border border-dashed border-edge p-8 text-center text-sm text-gray-500">No incident reports.</div> : (
        <ul className="divide-y divide-edge/60 overflow-hidden rounded-xl border border-edge bg-panel">
          {rows.map((r) => (
            <li key={r.id}>
              <Link href={`${base}/${r.id}`} className="flex flex-wrap items-start gap-x-4 gap-y-1 px-4 py-3 hover:bg-panel2/60">
                <span className="w-24 shrink-0 font-mono text-sm font-semibold text-gray-100">{r.number}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-gray-100">{r.typeLabel} · {r.project}{r.jobNo ? <span className="ml-1.5 text-xs font-normal text-gray-500">{r.jobNo}</span> : null}</span>
                  <span className="block text-xs text-gray-400">{when(r.occurredAt)} · {r.treatmentLabel} · {r.supervisor}{r.notifiable ? ` · SafeWork: ${r.safework}` : ""}</span>
                </span>
                {r.notifiable && <AlertTriangle size={16} className="shrink-0 text-red-400" aria-label="May be notifiable" />}
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${TONE[r.status] ?? ""}`}>{r.statusLabel}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function IncidentDetail({ id, back }: { id: string; back: string }) {
  const { loading, ok } = useIncidentAccess();
  const [d, setD] = useState<IncidentDetailDTO | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [signTick, setSignTick] = useState(0);
  const load = useCallback(() => {
    apiFetch(`/api/directors/incidents/${id}`).then(async (r) => (r.ok ? (setError(null), setD((await r.json()).incident)) : setError(await serverErrorMessage(r, "Couldn't load the report."))));
  }, [id]);
  useEffect(() => { if (ok) load(); }, [ok, load]);
  if (loading) return <p className="p-6 text-sm text-gray-500">Loading...</p>;
  if (!ok) return NO;
  if (error && !d) return <p className="p-6 text-sm text-red-400">{error}</p>;
  if (!d) return <p className="p-6 text-sm text-gray-500">Loading…</p>;
  const api = `/api/directors/incidents/${d.id}`;
  return (
    <div className="mx-auto h-full max-w-6xl overflow-y-auto p-4">
      <style>{PRINT_CSS}</style>
      <div className="mb-3 flex items-center justify-between">
        <Link href={back} className="text-xs text-brand-400 hover:underline">← Incident reports</Link>
        <button onClick={() => window.print()} className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white"><Printer size={14} /> Print / Save as PDF</button>
      </div>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <article id="print-sheet" className="w-full max-w-[210mm] flex-1 rounded-md border border-gray-300 bg-white p-6 text-gray-900 shadow-soft">
          <header className="keep mb-4 flex items-start justify-between gap-4 border-b-2 border-gray-800 pb-3">
            <div className="flex items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/logo.png" alt="Lobos" className="h-12 w-auto" />
              <div><div className="text-lg font-bold uppercase tracking-wide">Incident report</div><div className="text-xs text-gray-600">Lobos Contracting Pty Ltd - confidential</div></div>
            </div>
            <div className="text-right"><div className="font-mono text-xl font-bold">{d.number}</div><div className="text-xs">{d.statusLabel}</div></div>
          </header>
          {d.notifiable && (
            <div className="keep mb-4 border-2 border-red-700 p-2 text-sm">
              <div className="font-bold text-red-700">May be notifiable to SafeWork NSW</div>
              <div className="text-xs text-gray-700">Phone reported the SafeWork box was shown: <span className="font-semibold">{d.phoneReportedPromptShown ? "yes" : "no"}</span>. The box says: &quot;{SAFEWORK_PROMPT}&quot;</div>
              <div className="mt-1">Has SafeWork been called? <span className="font-semibold">{d.safework}</span>{d.serious ? " · ticked serious injury or illness" : ""}</div>
            </div>
          )}
          <table className="keep mb-4 w-full border-collapse"><tbody>
            <tr><th className={th}>Project</th><td className={td}>{d.project}{d.jobNo ? ` / ${d.jobNo}` : ""}</td></tr>
            <tr><th className={th}>When</th><td className={td}>{when(d.occurredAt)}</td></tr>
            <tr><th className={th}>Where on site</th><td className={td}>{d.location}</td></tr>
            <tr><th className={th}>Type</th><td className={td}>{d.typeLabel}</td></tr>
            <tr><th className={th}>Treatment</th><td className={td}>{d.treatmentLabel}</td></tr>
            <tr><th className={th}>Body part</th><td className={td}>{d.bodyPart}</td></tr>
            <tr><th className={th}>People involved</th><td className={td}>{d.people.map((p) => `${p.name}${p.company ? ` (${p.company})` : p.staff ? " (Lobos)" : ""}`).join(", ") || "-"}{d.others ? `\nOthers: ${d.others}` : ""}</td></tr>
            <tr><th className={th}>What happened</th><td className={td}>{d.whatHappened}</td></tr>
            <tr><th className={th}>Done straight away</th><td className={td}>{d.immediateAction}</td></tr>
            <tr><th className={th}>Witnesses</th><td className={td}>{d.witnesses ?? "-"}</td></tr>
          </tbody></table>
          {d.photoIds.length > 0 && (
            <div className="keep mb-4 grid grid-cols-3 gap-2">
              {d.photoIds.map((m) => (
                <a key={m} href={`${api}/photo/${m}`} target="_blank" rel="noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`${api}/photo/${m}`} alt="Incident photo" className="h-40 w-full rounded border border-gray-300 object-cover" />
                </a>
              ))}
            </div>
          )}
          <div className="keep border border-gray-400 p-2 text-sm">
            <div className="mb-1 text-xs font-bold uppercase tracking-wide text-gray-700">Supervisor</div>
            <div>{d.supervisor}{d.linkKind === "HANDOVER" ? " (hand-over link)" : ""} · sent {when(d.sentAt)}</div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {d.hasSignature && <img src={`${api}/signature`} alt="Supervisor's signature" className="mt-1 h-16 w-auto border-b border-gray-400 object-contain" />}
          </div>
          <SignedBy id={d.id} tick={signTick} />
          {d.events.length > 0 && (
            <section className="keep mt-4">
              <h2 className="mb-1 text-xs font-bold uppercase tracking-wide text-gray-700">Follow-up</h2>
              <ul className="space-y-1 text-sm">{d.events.map((e, i) => <li key={i}><span className="font-semibold">{e.label}</span> ({e.status}) · {e.by} · {when(e.at)}<div className="whitespace-pre-wrap text-gray-700">{e.note}</div></li>)}</ul>
            </section>
          )}
        </article>
        <aside className="w-full shrink-0 space-y-4 lg:w-80"><ReportFile id={d.id} /><SignLinks id={d.id} onChanged={() => setSignTick((n) => n + 1)} /><FollowUp d={d} onChanged={load} /></aside>
      </div>
    </div>
  );
}

// The people who signed the report on their own phone (the person involved, witnesses) - printed with it.
function SignedBy({ id, tick }: { id: string; tick: number }) {
  const [rows, setRows] = useState<SignRequestDTO[]>([]);
  useEffect(() => { apiFetch(`/api/directors/incidents/${id}/sign`).then(async (r) => r.ok && setRows((await r.json()).requests ?? [])); }, [id, tick]);
  const signed = rows.filter((r) => r.signOff);
  if (!signed.length) return null;
  return (
    <section className="keep mt-4 border border-gray-400 p-2 text-sm">
      <div className="mb-1 text-xs font-bold uppercase tracking-wide text-gray-700">Signed by</div>
      {signed.map((r) => (
        <div key={r.id} className="border-t border-gray-200 py-2 first:border-0">
          <div><span className="font-semibold">{r.signOff!.name}</span> ({r.roleLabel}) · {when(r.signOff!.at)} · <span className={r.signOff!.agrees ? "text-green-700" : "font-semibold text-red-700"}>{r.signOff!.agrees ? "true account" : "does not agree"}</span></div>
          {r.signOff!.statement && <div className="mt-1 whitespace-pre-wrap text-gray-800">&quot;{r.signOff!.statement}&quot;</div>}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/api/directors/incidents/${id}/signoffs/${r.signOff!.id}/signature`} alt={`${r.signOff!.name}'s signature`} className="mt-1 h-16 w-auto border-b border-gray-400 object-contain" />
        </div>
      ))}
    </section>
  );
}

// Signing links (Ilies, 8 Dec 2026: "a way for the guy affected to sign the report.. similar to how we do swms"): the
// owner makes a one-off link + QR for the person involved or a witness; they sign on any phone within 7 days.
function SignLinks({ id, onChanged }: { id: string; onChanged: () => void }) {
  const { user } = useAuth();
  const owner = isOwner(user?.email);
  const api = `/api/directors/incidents/${id}/sign`;
  const [rows, setRows] = useState<SignRequestDTO[] | null>(null);
  const [name, setName] = useState("");
  const [role, setRole] = useState<"PERSON" | "WITNESS">("PERSON");
  const [made, setMade] = useState<{ url: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const load = useCallback(() => { apiFetch(api).then(async (r) => (r.ok ? setRows((await r.json()).requests) : setError(await serverErrorMessage(r, "Couldn't load the signing links.")))); }, [api]);
  useEffect(() => { load(); }, [load]);
  async function make() {
    setBusy(true); setError(null); setCopied(false);
    const r = await apiFetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, role }) });
    setBusy(false);
    if (!r.ok) return setError(await serverErrorMessage(r, "Couldn't make the link."));
    const j = await r.json();
    setMade({ url: j.url, name }); setName(""); load(); onChanged();
  }
  async function cancel(rid: string) {
    const r = await apiFetch(`${api}/${rid}/cancel`, { method: "POST" });
    if (!r.ok) return setError(await serverErrorMessage(r, "Couldn't cancel it."));
    load(); onChanged();
  }
  const STATE: Record<string, string> = { OPEN: "waiting", SIGNED: "signed", EXPIRED: "ran out", CANCELLED: "cancelled" };
  return (
    <div className="rounded-xl border border-edge bg-panel p-4">
      <div className="mb-2 flex items-center gap-2 font-semibold text-gray-100"><PenLine size={16} /> Get it signed</div>
      {rows && rows.length > 0 && (
        <ul className="mb-3 space-y-1 text-sm">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-2">
              <span className="text-gray-200">{r.name} <span className="text-xs text-gray-500">({r.roleLabel}) · {STATE[r.state]}{r.signOff ? (r.signOff.agrees ? " - true account" : " - does not agree") : ""}</span></span>
              {owner && r.state === "OPEN" && <button className="text-xs text-red-400 hover:underline" onClick={() => cancel(r.id)}>Cancel</button>}
            </li>
          ))}
        </ul>
      )}
      {made && (
        <div className="mb-3 rounded-lg border border-edge bg-panel2 p-3">
          <p className="mb-2 text-xs text-gray-300">Link for <span className="font-semibold">{made.name}</span> - shown once. They scan the QR or open the link on their phone (7 days, one signature).</p>
          <QrCode text={made.url} size={200} className="mx-auto" />
          <button className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-edge px-3 py-1.5 text-xs text-gray-200" onClick={() => { void navigator.clipboard?.writeText(made.url).then(() => setCopied(true)); }}><Copy size={12} /> {copied ? "Copied" : "Copy the link"}</button>
        </div>
      )}
      {owner ? (
        <>
          <input className="w-full rounded-lg border border-edge bg-panel2 px-2.5 py-1.5 text-sm text-gray-200" maxLength={80} placeholder="Their name" value={name} onChange={(e) => setName(e.target.value)} />
          <select className="mt-2 w-full rounded-lg border border-edge bg-panel2 px-2.5 py-1.5 text-sm text-gray-200" value={role} onChange={(e) => setRole(e.target.value as "PERSON" | "WITNESS")} aria-label="Who they are">
            <option value="PERSON">Person involved (sees the injury details)</option>
            <option value="WITNESS">Witness (no treatment or body-part boxes - the account still shows)</option>
          </select>
          <button className="mt-2 w-full rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50" disabled={busy || name.trim().length < 2} onClick={make}>{busy ? "Making…" : "Make a signing link"}</button>
          {error && <p className="mt-1 text-xs text-red-400">{error}</p>}
          <p className="mt-2 text-xs text-gray-500">They read the report, say whether it&apos;s a true account, can add their own words, and sign with a finger.</p>
        </>
      ) : <p className="text-xs text-gray-500">Only the owner makes signing links.</p>}
    </div>
  );
}

// The incident report PDF kept with this record (Ilies, 8 Dec 2026: "incident reports to also be stored on the system").
// The newest is the current report; earlier ones stay listed. Nothing is ever deleted.
function ReportFile({ id }: { id: string }) {
  const [files, setFiles] = useState<IncidentFileDTO[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const api = `/api/directors/incidents/${id}/files`;
  const load = useCallback(() => {
    apiFetch(api).then(async (r) => (r.ok ? setFiles((await r.json()).files) : setError(await serverErrorMessage(r, "Couldn't load the report file."))));
  }, [api]);
  useEffect(() => { load(); }, [load]);
  async function send(file: File | undefined) {
    if (!file) return;
    setBusy(true); setError(null); setMsg(null);
    const dataUrl = await new Promise<string>((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.onerror = () => rej(fr.error); fr.readAsDataURL(file); }).catch(() => "");
    const r = await apiFetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fileName: file.name, dataUrl }) });
    setBusy(false);
    if (!r.ok) return setError(await serverErrorMessage(r, "Couldn't attach it."));
    setMsg("Attached."); load();
  }
  const current = files?.[0];
  const kb = (n: number) => `${Math.max(1, Math.round(n / 1024))} KB`;
  return (
    <div className="rounded-xl border border-edge bg-panel p-4">
      <div className="mb-2 flex items-center gap-2 font-semibold text-gray-100"><FileText size={16} /> Incident report (PDF)</div>
      {files === null && !error && <p className="text-xs text-gray-500">Loading…</p>}
      {current ? (
        <a href={`${api}/${current.id}`} target="_blank" rel="noreferrer" className="block rounded-lg border border-edge bg-panel2 p-2 text-sm text-brand-400 hover:underline">
          {current.fileName}
          <span className="block text-xs text-gray-500">v{current.version} · {kb(current.bytes)} · {current.by} · {when(current.at)}</span>
        </a>
      ) : files && <p className="text-xs text-gray-500">No report attached yet.</p>}
      {files && files.length > 1 && (
        <details className="mt-2 text-xs text-gray-400"><summary className="cursor-pointer">Earlier versions ({files.length - 1})</summary>
          <ul className="mt-1 space-y-1">{files.slice(1).map((f) => <li key={f.id}><a href={`${api}/${f.id}`} target="_blank" rel="noreferrer" className="text-brand-400 hover:underline">v{f.version} {f.fileName}</a> · {f.by} · {when(f.at)}</li>)}</ul>
        </details>
      )}
      <label className={`mt-3 flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white ${busy ? "opacity-50" : ""}`}>
        <Upload size={14} /> {busy ? "Attaching…" : current ? "Attach a newer version" : "Attach the report PDF"}
        <input type="file" accept="application/pdf,.pdf" className="hidden" disabled={busy} onChange={(e) => { void send(e.target.files?.[0]); e.target.value = ""; }} />
      </label>
      {msg && <p className="mt-1 text-xs text-green-400">{msg}</p>}
      {error && <p className="mt-1 text-xs text-red-400">{error}</p>}
      <p className="mt-2 text-xs text-gray-500">Only you and the directors see it. A newer version becomes the current one; earlier ones are kept.</p>
    </div>
  );
}

function FollowUp({ d, onChanged }: { d: IncidentDetailDTO; onChanged: () => void }) {
  const kinds = EVENT_KINDS.filter((k) => (d.status === "CLOSED" ? k === "REOPENED" : k !== "REOPENED"));
  const [kind, setKind] = useState<string>(kinds[0]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setKind(kinds[0]); }, [d.status]); // eslint-disable-line react-hooks/exhaustive-deps
  async function add() {
    setBusy(true); setError(null);
    const r = await apiFetch(`/api/directors/incidents/${d.id}/events`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, note, from: d.status }) });
    setBusy(false);
    if (!r.ok) return setError(await serverErrorMessage(r, "Couldn't add it."));
    setNote(""); onChanged();
  }
  return (
    <div className="rounded-xl border border-edge bg-panel p-4">
      <div className="mb-2 flex items-center justify-between"><span className="font-semibold text-gray-100">Follow-up</span><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${TONE[d.status] ?? ""}`}>{d.statusLabel}</span></div>
      <select className="w-full rounded-lg border border-edge bg-panel2 px-2.5 py-1.5 text-sm text-gray-200" value={kind} onChange={(e) => setKind(e.target.value)} aria-label="What">
        {kinds.map((k) => <option key={k} value={k}>{EVENT_LABEL[k]}</option>)}
      </select>
      <textarea className="mt-2 min-h-[90px] w-full rounded-lg border border-edge bg-panel2 px-2.5 py-1.5 text-sm text-gray-200" maxLength={1000} placeholder="The note (kept - never changed)" value={note} onChange={(e) => setNote(e.target.value)} />
      {error && <p className="mt-1 text-xs text-red-400">{error}</p>}
      <button className="mt-2 w-full rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50" disabled={busy || note.trim().length < 3} onClick={add}>{busy ? "Saving…" : "Add"}</button>
      <p className="mt-2 text-xs text-gray-500">The report itself can&apos;t be changed. Notes are added, never edited.</p>
    </div>
  );
}
