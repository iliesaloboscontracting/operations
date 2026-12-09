"use client";

// Incident reports (Ilies approved 25 Nov 2026) - the owner's /incidents (and the coordinator's, since 9 Dec 2026) and
// the directors' /directors/incidents share these. The owner, DIRECTOR and COORDINATOR logins only (the API checks:
// guardIncidentReaders / guardIncidentEditors; signing links stay the owner's). List (newest first, with the follow-up
// status), and one report laid out to print on A4. Two kinds since 9 Dec 2026 (Ilies: "based on what they are deemed as
// under the law"): a minor report is "Handled in-house" with no SafeWork wording at all; a notifiable one has its own
// layout with the regulator-notification record. A report sent on the old form shows exactly as it was stored. The
// report itself is never changed - follow-up notes and the SafeWork record are added, never edited. Health details stay
// here - never an AI, never a push.
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ClipboardCopy, Copy, Download, FileText, Mail, PenLine, Printer, ShieldAlert, Upload } from "lucide-react";
import QrCode from "@/components/QrCode";
import { useAuth } from "@/components/AuthProvider";
import { apiFetch, serverErrorMessage } from "@/lib/apiFetch";
import { isOwner, OWNER_EMAIL } from "@/lib/owner";
import { BUILDING_AGENT_EMAIL } from "@/lib/session";
import { PRINT_CSS } from "@/lib/siteDocs/browser";
import { EVENT_KINDS, EVENT_LABEL, TREATMENTS, mayOpenIncidents } from "@/lib/siteDocs/rules";
import { NONE_OF_THESE, REGULATOR_KINDS, S36_ITEMS, S37_ITEMS, SHOCK_SOURCES, classifyIncident, incidentMailto, type RegulatorKind } from "@/lib/siteDocs/incidentLaw";
import type { IncidentDetailDTO, IncidentRowDTO, RegulatorEntryDTO } from "@/lib/siteDocs/incidents";
import type { IncidentFileDTO } from "@/lib/siteDocs/incidentFiles";
import type { SignRequestDTO } from "@/lib/siteDocs/incidentSign";

const TONE: Record<string, string> = { OPEN: "bg-red-500/15 text-red-300", INVESTIGATING: "bg-amber-500/15 text-amber-300", CLOSED: "bg-emerald-500/15 text-emerald-300" };
const when = (iso: string) => new Date(iso).toLocaleString("en-AU", { timeZone: "Australia/Sydney", day: "2-digit", month: "2-digit", year: "numeric", hour: "numeric", minute: "2-digit" });
const th = "border border-gray-400 bg-gray-100 px-2 py-1 text-left text-[11px] font-semibold uppercase tracking-wide text-gray-700 w-48";
const td = "border border-gray-400 px-2 py-1.5 align-top text-sm text-gray-900 whitespace-pre-wrap";
const nowLocal = () => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
};

// The same rule as the API (guardIncidentReaders): the owner, DIRECTOR and COORDINATOR logins, never the Building Agent.
export function useIncidentAccess() {
  const { user, loading } = useAuth();
  return { loading, ok: !!user && mayOpenIncidents({ role: user.role, email: user.email ?? "" }, OWNER_EMAIL, BUILDING_AGENT_EMAIL) };
}
const NO = <p className="p-6 text-sm text-gray-500">Incident reports are for the owner, the directors and the coordinator only.</p>;

function KindBadge({ r }: { r: IncidentRowDTO }) {
  if (r.kind === "NOTIFIABLE") return <span className="inline-flex items-center gap-1 rounded-full bg-red-500/15 px-2 py-0.5 text-xs font-semibold text-red-300"><ShieldAlert size={12} /> Notifiable</span>;
  if (r.kind === "MINOR") return <span className="rounded-full bg-slate-500/15 px-2 py-0.5 text-xs text-slate-300">Handled in-house</span>;
  return <span className="rounded-full bg-slate-500/10 px-2 py-0.5 text-xs text-gray-500">Old form</span>;
}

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
      <p className="mb-4 mt-0.5 text-sm text-gray-500">Sent from the supervisors&apos; links. Only the owner, the directors and the coordinator see them.</p>
      {error && <p className="mb-3 text-sm text-red-400">{error}</p>}
      {!rows ? <p className="text-sm text-gray-500">Loading...</p> : rows.length === 0 ? <div className="rounded-xl border border-dashed border-edge p-8 text-center text-sm text-gray-500">No incident reports.</div> : (
        <ul className="divide-y divide-edge/60 overflow-hidden rounded-xl border border-edge bg-panel">
          {rows.map((r) => (
            <li key={r.id}>
              <Link href={`${base}/${r.id}`} className="flex flex-wrap items-start gap-x-4 gap-y-1 px-4 py-3 hover:bg-panel2/60">
                <span className="w-24 shrink-0 font-mono text-sm font-semibold text-gray-100">{r.number}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-gray-100">{r.typeLabel} · {r.project}{r.jobNo ? <span className="ml-1.5 text-xs font-normal text-gray-500">{r.jobNo}</span> : null}</span>
                  <span className="block text-xs text-gray-400">{when(r.occurredAt)} · {r.treatmentLabel} · {r.supervisor}{r.kind === "NOTIFIABLE" ? ` · ${r.classWords}` : ""}{r.safework !== "-" ? ` · ${r.safework}` : ""}</span>
                </span>
                <KindBadge r={r} />
                {r.possiblyNotifiable && <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-semibold text-amber-300">Possibly notifiable - check</span>}

                <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${TONE[r.status] ?? ""}`}>{r.statusLabel}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// A numbered section heading on the A4 sheet.
const Sec = ({ n, title, children }: { n: number; title: string; children: React.ReactNode }) => (
  <section className="keep mb-4">
    <h2 className="mb-1.5 border-b border-gray-300 pb-0.5 text-xs font-bold uppercase tracking-wide text-gray-800">{n}. {title}</h2>
    {children}
  </section>
);
const Rows = ({ rows }: { rows: [string, React.ReactNode][] }) => (
  <table className="w-full border-collapse"><tbody>{rows.map(([k, v]) => <tr key={k}><th className={th}>{k}</th><td className={td}>{v}</td></tr>)}</tbody></table>
);

export function IncidentDetail({ id, back }: { id: string; back: string }) {
  const { loading, ok } = useIncidentAccess();
  const [d, setD] = useState<IncidentDetailDTO | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [signTick, setSignTick] = useState(0);
  const [fileTick, setFileTick] = useState(0);
  const load = useCallback(() => {
    apiFetch(`/api/directors/incidents/${id}`).then(async (r) => (r.ok ? (setError(null), setD((await r.json()).incident)) : setError(await serverErrorMessage(r, "Couldn't load the report."))));
  }, [id]);
  useEffect(() => { if (ok) load(); }, [ok, load]);
  if (loading) return <p className="p-6 text-sm text-gray-500">Loading...</p>;
  if (!ok) return NO;
  if (error && !d) return <p className="p-6 text-sm text-red-400">{error}</p>;
  if (!d) return <p className="p-6 text-sm text-gray-500">Loading…</p>;
  const api = `/api/directors/incidents/${d.id}`;
  const notifiable = d.kind === "NOTIFIABLE";
  const old = d.kind === "OLD_FORM";
  const people = d.people.map((p) => `${p.name}${p.company ? ` (${p.company})` : p.staff ? " (Lobos)" : ""}`).join(", ") || "-";
  const tickList = (xs: { label: string }[]) => (xs.length ? xs.map((x) => x.label).join("\n") : "None of these");
  let n = 0;
  return (
    <div className="mx-auto h-full max-w-6xl overflow-y-auto p-4">
      <style>{PRINT_CSS}</style>
      <div className="mb-3 flex items-center justify-between">
        <Link href={back} className="text-xs text-brand-400 hover:underline">← Incident reports</Link>
        <button onClick={() => window.print()} className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white"><Printer size={14} /> Print / Save as PDF</button>
      </div>
      {d.possiblyNotifiable && <CheckMarker d={d} onChanged={load} />}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <article id="print-sheet" className="w-full max-w-[210mm] flex-1 rounded-md border border-gray-300 bg-white p-6 text-gray-900 shadow-soft">
          <header className={`keep mb-4 flex items-start justify-between gap-4 border-b-2 pb-3 ${notifiable ? "border-red-700" : "border-gray-800"}`}>
            <div className="flex items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/logo.png" alt="Lobos" className="h-12 w-auto" />
              <div>
                <div className="text-lg font-bold uppercase tracking-wide">{notifiable ? "Notifiable incident report" : "Incident report"}</div>
                <div className="text-xs text-gray-600">Lobos Contracting Pty Ltd - confidential</div>
              </div>
            </div>
            <div className="text-right">
              <div className="font-mono text-xl font-bold">{d.number}</div>
              <div className="text-xs">{d.statusLabel}</div>
              <div className={`mt-1 inline-block rounded px-1.5 py-0.5 text-[11px] font-semibold ${notifiable ? "bg-red-700 text-white" : old ? "border border-gray-400 text-gray-600" : "border border-gray-500 text-gray-700"}`}>
                {notifiable ? "Notifiable" : old ? "Old form" : "Handled in-house"}
              </div>
            </div>
          </header>

          {notifiable && (
            <div className="keep mb-4 border-2 border-red-700 p-2 text-sm">
              <div className="font-bold text-red-700">Notifiable incident - {d.classWords}</div>
              <div className="text-xs text-gray-700">Work Health and Safety Act 2011 (NSW) s35{d.lawSections ? `, ${d.lawSections}` : ""}. SafeWork NSW must be notified immediately after becoming aware (s38); keep the site undisturbed until an inspector says otherwise (s39); keep this record for at least 5 years.</div>
              {d.phoneReportedPromptShown
                ? <div className="mt-1">Supervisor&apos;s answer on the phone: <span className="font-semibold">{d.safework}</span> · Phone reported the SafeWork box was shown: <span className="font-semibold">yes</span> (the red &quot;call management&quot; box)</div>
                : <div className="mt-1">Not asked on the phone - it wasn&apos;t classed notifiable when it was sent.</div>}
            </div>
          )}
          {old && (
            // IL-002 (Ilies approved 9 Dec 2026): a report sent on the old form isn't classed under the law - no SafeWork
            // wording and no regulator section until someone reclassifies it.
            <div className="keep mb-4 border border-gray-500 p-2 text-sm font-semibold text-gray-800">Old form - not classed under the law; reclassify to confirm.</div>
          )}
          {!notifiable && d.recordKept && (
            // IL-010(a): what was recorded stays on the report whatever the class is now.
            <div className="keep mb-4 border border-gray-500 p-2 text-sm text-gray-800">
              <div className="font-semibold">{d.recordKept}</div>
              {d.safework !== "-" && <div className="mt-1">Supervisor&apos;s answer on the phone: <span className="font-semibold">{d.safework}</span></div>}
            </div>
          )}

          <Sec n={++n} title="Report details">
            <Rows rows={[
              ["Project / job", `${d.project}${d.jobNo ? ` / ${d.jobNo}` : ""}`],
              ["When it happened", when(d.occurredAt)],
              ["Where on site", d.location],
              ["Reported by", `${d.supervisor}${d.linkKind === "HANDOVER" ? " (hand-over link)" : ""} · sent ${when(d.sentAt)}`],
              ["Status", d.statusLabel],
            ]} />
          </Sec>
          <Sec n={++n} title="Classification">
            <Rows rows={[
              ["Type", d.typeLabel],
              ["Treatment", d.treatmentLabel],
              ["Body part", d.bodyPart],
              ...(old ? [] : [["Involved any of these?", tickList(d.s36)], ["Did any of these happen?", tickList(d.s37)]] as [string, string][]),
              ...(d.shockSourceLabel ? [["Electric shock - power source", d.shockSourceLabel]] as [string, string][] : []),
              ["Classification", notifiable ? `Notifiable incident - ${d.classWords}` : old ? "Sent on the old form (before 9 Dec 2026) - shown as stored" : "Handled in-house"],
              ...(d.reclassified ? [
                ["Sent as", `${d.sentAs.classLabel}\nTreatment: ${d.sentAs.treatmentLabel}${d.sentAs.s36.length || d.sentAs.s37.length ? `\nTicked: ${[...d.sentAs.s36, ...d.sentAs.s37].join("; ")}` : ""}`],
                ...d.classHistory.filter((h) => h.kind === "RECLASS").map((h, i) => [`Reclassified${i ? ` (${i + 1})` : ""}`, `By ${h.by} on ${when(h.at)}: ${h.reason}\n-> ${h.classLabel}; treatment ${h.treatmentLabel}`] as [string, string]),
              ] as [string, string][] : []),
            ]} />
          </Sec>
          <Sec n={++n} title="What happened">
            <Rows rows={[["What happened", d.whatHappened], ["Done straight away", d.immediateAction]]} />
          </Sec>
          <Sec n={++n} title="People">
            <Rows rows={[["People involved", `${people}${d.others ? `\nOthers: ${d.others}` : ""}`], ["Injured", d.injured === null ? "Not recorded on this report (sent before the Injured? tick) - see the attached report" : d.injured.join(", ") || "None"], ["Witnesses", d.witnesses ?? "-"]]} />
          </Sec>
          {d.regulator && (
            <Sec n={++n} title="Regulator notification (SafeWork NSW)">
              {!d.regulatorOpen && <p className="mb-1 text-[11px] text-gray-600">Kept as recorded - read only while the report isn&apos;t notifiable.</p>}
              <RegulatorSheet current={d.regulator.current} />
              {d.regulator.history.length > 1 && <p className="mt-1 text-[11px] text-gray-600">{d.regulator.history.length} entries kept - the newest of each is shown.</p>}
            </Sec>
          )}
          {d.photoIds.length > 0 && (
            <Sec n={++n} title="Photos">
              <div className="grid grid-cols-3 gap-2">
                {d.photoIds.map((m) => (
                  <a key={m} href={`${api}/photo/${m}`} target="_blank" rel="noreferrer">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`${api}/photo/${m}`} alt="Incident photo" className="h-40 w-full rounded border border-gray-300 object-cover" />
                  </a>
                ))}
              </div>
            </Sec>
          )}
          <Sec n={++n} title="Sign-off">
            <div className="border border-gray-400 p-2 text-sm">
              <div className="mb-1 text-xs font-bold uppercase tracking-wide text-gray-700">Supervisor</div>
              <div>{d.supervisor}{d.linkKind === "HANDOVER" ? " (hand-over link)" : ""} · sent {when(d.sentAt)}</div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {d.hasSignature && <img src={`${api}/signature`} alt="Supervisor's signature" className="mt-1 h-16 w-auto border-b border-gray-400 object-contain" />}
            </div>
            <SignedBy id={d.id} tick={signTick} />
          </Sec>
          {d.events.length > 0 && (
            <Sec n={++n} title="Follow-up">
              <ul className="space-y-1 text-sm">{d.events.map((e, i) => <li key={i}><span className="font-semibold">{e.label}</span> ({e.status}) · {e.by} · {when(e.at)}<div className="whitespace-pre-wrap text-gray-700">{e.note}</div></li>)}</ul>
            </Sec>
          )}
        </article>
        <aside className="w-full shrink-0 space-y-4 lg:w-80">
          <EmailSummary d={d} tick={fileTick} />
          <ReportFile id={d.id} onChanged={() => setFileTick((x) => x + 1)} />
          <ClassForm d={d} onChanged={load} />
          {d.regulator && d.regulatorOpen && <RegulatorForm d={d} onChanged={load} />}
          <SignLinks id={d.id} onChanged={() => setSignTick((x) => x + 1)} />
          <FollowUp d={d} onChanged={load} />
        </aside>
      </div>
    </div>
  );
}

// The regulator-notification record as it prints: the current answer of each kind, with who recorded it and when.
function RegulatorSheet({ current }: { current: Partial<Record<RegulatorKind, RegulatorEntryDTO>> }) {
  const by = (e?: RegulatorEntryDTO) => (e ? <div className="mt-0.5 text-[11px] text-gray-500">Recorded by {e.by}, {when(e.recordedAt)}</div> : null);
  const notYet = <span className="text-gray-500">Not recorded yet</span>;
  const yn = (v: boolean | null) => (v === true ? "Yes" : v === false ? "No" : "-");
  const n = current.NOTIFIED, r = current.REFERENCE, s = current.SITE, i = current.INSPECTOR, w = current.WRITTEN_NOTICE;
  return (
    <Rows rows={[
      ["SafeWork NSW notified", n ? <>{n.at ? when(n.at) : "-"} - by {n.text}{by(n)}</> : notYet],
      ["Notification / reference no.", r ? <>{r.text}{by(r)}</> : notYet],
      ["Site preserved (s39)", s ? <>{s.yes ? "Yes - left undisturbed" : "No"}{s.text ? `\n${s.yes ? "" : "Disturbed: "}${s.text}` : ""}{by(s)}</> : notYet],
      ["Inspector attended", i ? <>{yn(i.yes)}{i.yes && i.at ? ` - ${when(i.at)}` : ""}{i.text ? `\n${i.text}` : ""}{by(i)}</> : notYet],
      ["Written notice within 48 h (s38(4))", w ? <>{w.yes ? `Requested${w.at ? ` - sent ${when(w.at)}` : " - not sent yet"}` : "Not requested"}{w.text ? `\n${w.text}` : ""}{by(w)}</> : notYet],
    ]} />
  );
}

// Filling in the record (office side: the owner, a director or the coordinator). Each save is a new entry, kept with who.
function RegulatorForm({ d, onChanged }: { d: IncidentDetailDTO; onChanged: () => void }) {
  const [kind, setKind] = useState<RegulatorKind>("NOTIFIED");
  const [at, setAt] = useState("");
  const [text, setText] = useState("");
  const [yes, setYes] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { setAt(""); setText(""); setYes(null); setError(null); }, [kind]);
  async function save() {
    setBusy(true); setError(null); setMsg(null);
    const r = await apiFetch(`/api/directors/incidents/${d.id}/regulator`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, at: at || null, text, yes, basedOn: d.regulator?.current[kind]?.id ?? null }) });
    setBusy(false);
    if (!r.ok) { const m = await serverErrorMessage(r, "Couldn't save it."); if (r.status === 409) onChanged(); return setError(m); }
    setMsg("Saved."); setAt(""); setText(""); setYes(null); onChanged();
  }
  const field = "mt-2 w-full rounded-lg border border-edge bg-panel2 px-2.5 py-1.5 text-sm text-gray-200";
  const YesNo = ({ q }: { q: string }) => (
    <div className="mt-2 text-sm text-gray-300">{q}
      <div className="mt-1 flex gap-2">{[true, false].map((v) => <button key={String(v)} type="button" aria-pressed={yes === v} onClick={() => setYes(v)} className={`flex-1 rounded-lg border px-2 py-1 ${yes === v ? "border-brand-500 bg-brand-600/30 text-white" : "border-edge text-gray-300"}`}>{v ? "Yes" : "No"}</button>)}</div>
    </div>
  );
  return (
    <div className="rounded-xl border border-red-500/40 bg-panel p-4">
      <div className="mb-2 flex items-center gap-2 font-semibold text-gray-100"><ShieldAlert size={16} className="text-red-400" /> SafeWork NSW record</div>
      <select className="w-full rounded-lg border border-edge bg-panel2 px-2.5 py-1.5 text-sm text-gray-200" value={kind} onChange={(e) => setKind(e.target.value as RegulatorKind)} aria-label="Which part">
        {REGULATOR_KINDS.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
      </select>
      {kind === "NOTIFIED" && (<>
        <input type="datetime-local" className={field} value={at} max={nowLocal()} onChange={(e) => setAt(e.target.value)} aria-label="When SafeWork was notified" />
        <input className={field} maxLength={200} placeholder="Who notified SafeWork NSW" value={text} onChange={(e) => setText(e.target.value)} />
      </>)}
      {kind === "REFERENCE" && <input className={field} maxLength={60} placeholder="Notification / reference number" value={text} onChange={(e) => setText(e.target.value)} />}
      {kind === "SITE" && (<>
        <YesNo q="Was the site left undisturbed?" />
        <textarea className={`${field} min-h-[70px]`} maxLength={1000} placeholder={yes === false ? "What was disturbed and why (e.g. to help someone or make it safe)" : "Note (optional)"} value={text} onChange={(e) => setText(e.target.value)} />
      </>)}
      {kind === "INSPECTOR" && (<>
        <YesNo q="Did an inspector attend?" />
        {yes && <input type="datetime-local" className={field} value={at} max={nowLocal()} onChange={(e) => setAt(e.target.value)} aria-label="When the inspector attended" />}
        <input className={field} maxLength={200} placeholder="Note (optional)" value={text} onChange={(e) => setText(e.target.value)} />
      </>)}
      {kind === "WRITTEN_NOTICE" && (<>
        <YesNo q="Did SafeWork ask for written notice (within 48 hours)?" />
        {yes && <input type="datetime-local" className={field} value={at} max={nowLocal()} onChange={(e) => setAt(e.target.value)} aria-label="When the written notice was sent" />}
        <input className={field} maxLength={200} placeholder="Note (optional)" value={text} onChange={(e) => setText(e.target.value)} />
      </>)}
      {error && <p className="mt-1 text-xs text-red-400">{error}</p>}
      {msg && <p className="mt-1 text-xs text-green-400">{msg}</p>}
      <button className="mt-2 w-full rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</button>
      <p className="mt-2 text-xs text-gray-500">Kept with your name and the time - a newer entry becomes the current answer, earlier ones stay. Nothing is sent to anyone.</p>
    </div>
  );
}

// IL-003 (Ilies approved 9 Dec 2026): "Possibly notifiable - check" - on this page and the list only, outside the
// printed sheet (never the print, the email, a push or the site link). It clears when the class is changed, or when
// someone records "checked - not notifiable" with why.
function CheckMarker({ d, onChanged }: { d: IncidentDetailDTO; onChanged: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function checked() {
    setBusy(true); setError(null);
    const r = await apiFetch(`/api/directors/incidents/${d.id}/class`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "CHECKED", reason, basedOn: d.classEventId }) });
    setBusy(false);
    if (!r.ok) { const m = await serverErrorMessage(r, "Couldn't save it."); if (r.status === 409) onChanged(); return setError(m); }
    setReason(""); onChanged();
  }
  return (
    <div className="mb-3 rounded-xl border border-amber-500/50 bg-amber-500/10 p-3 text-sm text-amber-100">
      <div className="flex items-center gap-2 font-semibold"><AlertTriangle size={16} /> Possibly notifiable - check</div>
      <p className="mt-1 text-xs text-amber-200/80">It went beyond first aid (a doctor or clinic, lost time, or the head, face, eyes, neck or back). Check how the person is - if it became serious (e.g. admitted to hospital), change the class; if not, record that it was checked.</p>
      <div className="mt-2 flex flex-col gap-2 sm:flex-row">
        <input className="flex-1 rounded-lg border border-edge bg-panel2 px-2.5 py-1.5 text-sm text-gray-200" maxLength={300} placeholder="Checked how? (e.g. spoke to him, back at work, no admission)" value={reason} onChange={(e) => setReason(e.target.value)} />
        <button className="rounded-lg border border-amber-400/60 px-3 py-1.5 text-sm font-semibold disabled:opacity-50" disabled={busy || reason.trim().length < 3} onClick={checked}>{busy ? "Saving…" : "Checked - not notifiable"}</button>
      </div>
      {error && <p className="mt-1 text-xs text-red-300">{error}</p>}
    </div>
  );
}

// IL-001 (Ilies approved 9 Dec 2026: "all three reclassify"): change the class after Send - the two legal questions, the
// treatment and why. Kept with who and when; the values sent stay on the report. Turning it notifiable sends the
// notifiable alert the first time. Nobody outside is contacted.
function ClassForm({ d, onChanged }: { d: IncidentDetailDTO; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const keys = (xs: { key: string }[]) => (xs.length ? xs.map((x) => x.key) : d.kind === "OLD_FORM" ? [] : [NONE_OF_THESE]);
  const [s36, setS36] = useState<string[]>(keys(d.s36));
  const [s37, setS37] = useState<string[]>(keys(d.s37));
  const [treatment, setTreatment] = useState<string>(d.treatment);
  const [shock, setShock] = useState<string>(d.shockSource ?? "");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setS36(keys(d.s36)); setS37(keys(d.s37)); setTreatment(d.treatment); setShock(d.shockSource ?? ""); }, [d.classEventId]); // eslint-disable-line react-hooks/exhaustive-deps
  const shockTicked = s37.includes("ELECTRIC_SHOCK");
  const real = (xs: string[]) => xs.filter((x) => x !== NONE_OF_THESE);
  const toggle = (set: (f: (xs: string[]) => string[]) => void, key: string) => set((xs) => key === NONE_OF_THESE ? (xs.includes(key) ? [] : [key])
    : xs.includes(key) ? xs.filter((x) => x !== key) : [...xs.filter((x) => x !== NONE_OF_THESE), key]);
  const willBe = treatment && TREATMENTS.some((t) => t.key === treatment) && (!shockTicked || shock) ? classifyIncident({ treatment, s36: real(s36), s37: real(s37), shockSource: shockTicked ? shock : null }).cls : null;
  async function save() {
    setBusy(true); setError(null);
    const r = await apiFetch(`/api/directors/incidents/${d.id}/class`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ s36, s37, shockSource: shockTicked ? shock : null, treatment, reason, basedOn: d.classEventId }) });
    setBusy(false);
    if (!r.ok) { const m = await serverErrorMessage(r, "Couldn't change it."); if (r.status === 409) onChanged(); return setError(m); }
    setReason(""); setOpen(false); onChanged();
  }
  const box = "flex w-full items-center gap-2 rounded-lg border px-2 py-1 text-left text-xs";
  const List = ({ items, on, set }: { items: readonly { key: string; label: string }[]; on: string[]; set: (f: (xs: string[]) => string[]) => void }) => (
    <div className="mt-1 space-y-1">{[...items, { key: NONE_OF_THESE, label: "None of these" }].map((i) => (
      <button key={i.key} type="button" aria-pressed={on.includes(i.key)} onClick={() => toggle(set, i.key)} className={`${box} ${on.includes(i.key) ? "border-brand-500 bg-brand-600/30 text-white" : "border-edge text-gray-300"}`}>{i.label}</button>
    ))}</div>
  );
  return (
    <div className="rounded-xl border border-edge bg-panel p-4">
      <div className="mb-1 flex items-center justify-between gap-2 font-semibold text-gray-100"><span>Classification</span>
        <button className="text-xs font-normal text-brand-400 hover:underline" onClick={() => setOpen((x) => !x)}>{open ? "Cancel" : "Change the class"}</button>
      </div>
      <p className="text-xs text-gray-400">Now: {d.kind === "NOTIFIABLE" ? `Notifiable - ${d.classWords}` : d.kind === "MINOR" ? "Handled in-house" : "Old form - not classed under the law"}{d.reclassified ? " (changed after it was sent)" : ""}</p>
      {open && (
        <div className="mt-2">
          <select className="w-full rounded-lg border border-edge bg-panel2 px-2.5 py-1.5 text-sm text-gray-200" value={treatment} onChange={(e) => setTreatment(e.target.value)} aria-label="Treatment">
            {!TREATMENTS.some((t) => t.key === treatment) && <option value="">Treatment…</option>}
            {TREATMENTS.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
          </select>
          <div className="mt-2 text-xs font-semibold text-gray-300">Did it involve any of these?</div>
          <List items={S36_ITEMS} on={s36} set={setS36} />
          <div className="mt-2 text-xs font-semibold text-gray-300">Did any of these happen?</div>
          <List items={S37_ITEMS} on={s37} set={setS37} />
          {shockTicked && (
            <select className="mt-2 w-full rounded-lg border border-edge bg-panel2 px-2.5 py-1.5 text-sm text-gray-200" value={shock} onChange={(e) => setShock(e.target.value)} aria-label="Electric shock - power source">
              <option value="">What was the power source?</option>
              {SHOCK_SOURCES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
          )}
          <textarea className="mt-2 min-h-[60px] w-full rounded-lg border border-edge bg-panel2 px-2.5 py-1.5 text-sm text-gray-200" maxLength={300} placeholder="Why (e.g. the doctor's visit turned into an admission)" value={reason} onChange={(e) => setReason(e.target.value)} />
          {willBe && <p className="mt-1 text-xs text-gray-400">It will be: <span className="font-semibold">{willBe === "NOTIFIABLE" ? "Notifiable" : "Handled in-house"}</span></p>}
          {error && <p className="mt-1 text-xs text-red-400">{error}</p>}
          <button className="mt-2 w-full rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50" disabled={busy || !willBe || s36.length === 0 || s37.length === 0 || reason.trim().length < 3} onClick={save}>{busy ? "Saving…" : "Save the new class"}</button>
          <p className="mt-2 text-xs text-gray-500">Kept with your name, the time and why. What was sent stays on the report.</p>
        </div>
      )}
      {d.classHistory.filter((h) => h.kind === "CHECKED").map((h, i) => <p key={i} className="mt-2 text-xs text-gray-400">Checked - not notifiable: {h.by}, {when(h.at)} - {h.reason}</p>)}
    </div>
  );
}

// "Email summary" (Ilies, 9 Dec 2026): a short email with no recipient - Ilies picks who each time - built by plain code
// from the report. The PDF can't ride on a mailto: link, so "Download PDF" saves the attached report to drag in.
function EmailSummary({ d, tick }: { d: IncidentDetailDTO; tick: number }) {
  const [file, setFile] = useState<IncidentFileDTO | null | undefined>(undefined);
  const [copied, setCopied] = useState(false);
  useEffect(() => { apiFetch(`/api/directors/incidents/${d.id}/files`).then(async (r) => setFile(r.ok ? ((await r.json()).files?.[0] ?? null) : null)); }, [d.id, tick]);
  const text = `Subject: ${d.email.subject}\n\n${d.email.body}`;
  return (
    <div className="rounded-xl border border-edge bg-panel p-4">
      <div className="mb-2 flex items-center gap-2 font-semibold text-gray-100"><Mail size={16} /> Email summary</div>
      <pre className="mb-2 whitespace-pre-wrap rounded-lg border border-edge bg-panel2 p-2 font-sans text-xs text-gray-300">{text}</pre>
      <a href={incidentMailto(d.email)} className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white"><Mail size={14} /> Email summary</a>
      <div className="mt-2 flex gap-2">
        <button className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-edge px-3 py-1.5 text-xs text-gray-200" onClick={() => { void navigator.clipboard?.writeText(text).then(() => setCopied(true)); }}><ClipboardCopy size={12} /> {copied ? "Copied" : "Copy"}</button>
        {file ? (
          <a href={`/api/directors/incidents/${d.id}/files/${file.id}`} download={file.fileName} className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-edge px-3 py-1.5 text-xs text-gray-200"><Download size={12} /> Download PDF</a>
        ) : (
          <button className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-edge px-3 py-1.5 text-xs text-gray-500" onClick={() => window.print()} title="No report PDF attached yet - this prints the page (Save as PDF)"><Printer size={12} /> Save as PDF</button>
        )}
      </div>
      <p className="mt-2 text-xs text-gray-500">No address is filled in - you choose who it goes to. Attach the PDF yourself (an email link can&apos;t carry it).{file === null ? " No report PDF is attached to this record yet." : ""}</p>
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
function ReportFile({ id, onChanged }: { id: string; onChanged: () => void }) {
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
    setMsg("Attached."); load(); onChanged();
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
      <p className="mt-2 text-xs text-gray-500">Only the owner, the directors and the coordinator see it. A newer version becomes the current one; earlier ones are kept.</p>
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
