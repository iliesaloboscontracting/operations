"use client";

import { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { History, Mail, Phone, Plus } from "lucide-react";
import PageShell from "@/components/PageShell";
import { useAuth } from "@/components/AuthProvider";
import { apiFetch, serverErrorMessage } from "@/lib/apiFetch";
import TicketForm, { type TicketDTO } from "@/components/compliance/TicketForm";
import { Files, StateChip, btn, btnPrimary, dmy, input, type FileDTO, type State } from "@/components/compliance/shared";
import { TICKET_KINDS } from "@/lib/compliance/rules";

// A person's page (Ilies, 8 Dec 2026: "be able to click of the guys names and have all their information.. tickets with
// photos of the tickets licences with photos of them address etc just everything we have on them"). Managers and Admins
// see and edit it (never the Building Agent login). Tickets, photos and details are the same records accounts keep on
// /accounts/compliance - one copy. Photos the worker sends from their phone ("My tickets") wait here until checked.

type Ticket = TicketDTO & { state: State; files: FileDTO[] };
type Sent = { id: string; at: string; status: "PENDING" | "CONFIRMED" | "REJECTED"; statusText: string; forTicket: string; ticketId: string | null; kind: string | null; note: string | null; decidedBy: string | null; decidedAt: string | null; reason: string | null };
type Profile = {
  person: { id: string; name: string; role: string | null; category: string | null; phone: string | null; email: string | null; active: boolean; legacyTickets: string | null; payClass: string | null; status: string | null };
  details: { address: string | null; emergencyName: string | null; emergencyPhone: string | null; emergencyRelation: string | null; startDate: string | null; inductionDate: string | null; updatedBy: string | null; updatedAt: string | null };
  tickets: Ticket[];
  days: { date: string; shift: string; site: string; role: string | null; times: string | null; notRunning: boolean }[];
  signIns: { id: string; date: string; in: string; out: string | null; status: string; place: string }[];
  sent: Sent[];
  swms: { id: string; project: string; title: string; version: number; role: string; at: string }[];
  history: { id: string; at: string; by: string; field: string; before: string | null; after: string | null; what: string }[];
  views: { id: string; at: string; by: string; what: string }[] | null; // PP2-008: the owner only
  today: string;
};

const card = "mb-4 rounded-xl border border-edge bg-panel";
const head = "flex flex-wrap items-center justify-between gap-2 border-b border-edge px-3 py-2";
const h2 = "text-sm font-semibold text-gray-100";
const time = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit", timeZone: "Australia/Sydney" }) : "-");
const when = (iso: string) => new Date(iso).toLocaleString("en-AU", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Australia/Sydney" });
const dayName = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" });
const FIELD: Record<string, string> = {
  address: "Address", emergencyName: "Emergency contact", emergencyPhone: "Emergency phone", emergencyRelation: "Relationship", startDate: "Start date",
  inductionDate: "Induction", kind: "Ticket", label: "Class / detail", number: "Number", issueDate: "Issued", expiryDate: "Expires", notes: "Notes",
  status: "Status", archivedReason: "Archived because", replacesId: "Renews", photo: "Photo",
};

export default function PersonPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { canEdit, loading } = useAuth();
  const base = `/api/labour/${id}`;
  const [p, setP] = useState<Profile | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [form, setForm] = useState<{ ticket?: TicketDTO; renewing?: boolean } | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editDetails, setEditDetails] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  const load = useCallback(() => apiFetch(base).then(async (r) => {
    if (r.ok) { setP(await r.json()); setProblem(null); }
    else setProblem(r.status === 404 ? "There's no person page for them - it's for site crew on the Labour register (office staff and directors' details stay with accounts)." : await serverErrorMessage(r, "Couldn't open this page."));
  }), [base]);
  useEffect(() => { load(); }, [load]);

  async function post(url: string, body: unknown, fail: string) {
    const res = await apiFetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!res.ok) { setError(await serverErrorMessage(res, fail)); return false; }
    setError(null);
    await load();
    return true;
  }
  async function act(t: TicketDTO, action: "ARCHIVE" | "RESTORE") {
    const reason = action === "ARCHIVE" ? prompt("Why archive it? (e.g. no longer held, entered by mistake)") : "";
    if (action === "ARCHIVE" && !reason) return;
    await post(`${base}/tickets/${t.id}`, { action, reason }, "Couldn't change it.");
  }

  if (!loading && !canEdit) return <PageShell title="Person"><p className="text-sm text-gray-400">This page is for Managers and Admins.</p></PageShell>;
  if (problem) return <PageShell title="Person"><p className="text-sm text-gray-400">{problem} <Link href="/labour" className="text-brand-300 hover:underline">Back to Labour</Link></p></PageShell>;
  if (!p) return <PageShell title="Person"><p className="text-sm text-gray-500">Loading…</p></PageShell>;

  const pending = p.sent.filter((s) => s.status === "PENDING");
  const decided = p.sent.filter((s) => s.status !== "PENDING");
  const tickets = p.tickets.filter((t) => showArchived || t.status === "ACTIVE");
  const upcoming = p.days.filter((d) => d.date >= p.today), past = p.days.filter((d) => d.date < p.today).reverse();
  const pr = p.person;

  return (
    <PageShell title={pr.name} subtitle={[pr.role, pr.category, pr.payClass, pr.active ? null : "inactive"].filter(Boolean).join(" · ") || undefined}
      actions={<Link href="/labour" className="text-sm text-brand-300 hover:underline">← Labour</Link>}>
      <div className="mb-4 flex flex-wrap gap-3 text-sm">
        {pr.phone && <a href={`tel:${pr.phone}`} className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-panel px-3 py-1.5 text-gray-200 hover:bg-panel2"><Phone size={14} /> {pr.phone}</a>}
        {pr.email && <a href={`mailto:${pr.email}`} className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-panel px-3 py-1.5 text-gray-200 hover:bg-panel2"><Mail size={14} /> {pr.email}</a>}
      </div>
      {error && <p className="mb-3 rounded-lg bg-red-900/30 px-3 py-2 text-sm text-red-300">{error}</p>}

      {pending.length > 0 && (
        <section className={`${card} border-amber-500/50`} data-testid="person-sent">
          <div className={head}><h2 className={`${h2} text-amber-200`}>Sent by worker - check ({pending.length})</h2><span className="text-xs text-gray-400">From their phone. Nothing goes on their record until you confirm it.</span></div>
          <div className="divide-y divide-edge/60">
            {pending.map((s) => <SentCheck key={s.id} s={s} base={base} tickets={p.tickets.filter((t) => t.status === "ACTIVE")} post={post} />)}
          </div>
        </section>
      )}

      <section className={card}>
        <div className={head}>
          <h2 className={h2}>Tickets and licences</h2>
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs text-gray-400"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived</label>
            <button onClick={() => setForm({})} className={`${btn} inline-flex items-center gap-1`}><Plus size={12} /> Add a ticket</button>
          </div>
        </div>
        {pr.legacyTickets && <p className="border-b border-edge/60 px-3 py-2 text-xs text-gray-400"><span className="text-gray-500">From the Labour register (free text):</span> {pr.legacyTickets}</p>}
        {form && <div className="p-3"><TicketForm apiBase={base} resourceId={pr.id} ticket={form.ticket} renewing={form.renewing} onDone={() => { setForm(null); load(); }} onCancel={() => setForm(null)} /></div>}
        <div className="divide-y divide-edge/60">
          {tickets.length === 0 && !form && <p className="px-3 py-3 text-sm text-gray-500">No tickets recorded yet. Add them here, or the worker can send photos from their phone (My tickets, after a sign-in on a supervisor&apos;s QR).</p>}
          {tickets.map((t) => (
            <div key={t.id} className="px-3 py-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-gray-100">{t.displayLabel}</span>
                <StateChip state={t.status === "ACTIVE" ? t.state : null} />
                {t.number && <span className="text-xs text-gray-400">No. {t.number}</span>}
                <span className="ml-auto text-xs text-gray-400">Issued {dmy(t.issueDate)} · {t.expiryDate ? `expires ${dmy(t.expiryDate)}` : "no expiry"}</span>
              </div>
              {t.archivedReason && <p className="mt-0.5 text-xs text-gray-500">Archived: {t.archivedReason}</p>}
              {t.notes && <p className="mt-0.5 text-xs text-gray-400">{t.notes}</p>}
              {t.files.some((f) => f.mime.startsWith("image/")) && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {t.files.filter((f) => f.mime.startsWith("image/")).map((f) => (
                    <a key={f.id} href={`${base}/files/${f.id}`} target="_blank" rel="noopener noreferrer" title={`${f.originalName} - ${f.uploadedBy}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={`${base}/files/${f.id}`} alt={t.displayLabel} className="h-28 w-auto max-w-[12rem] rounded-lg border border-edge object-cover" loading="lazy" />
                    </a>
                  ))}
                </div>
              )}
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Files apiBase={base} files={t.files} owner={{ ticketId: t.id }} onChanged={load} />
                <span className="ml-auto flex gap-2">
                  {t.status === "ACTIVE" ? (
                    <>
                      <button className={btn} onClick={() => setForm({ ticket: t, renewing: true })}>Renew</button>
                      <button className={btn} onClick={() => setForm({ ticket: t })}>Edit</button>
                      <button className={btn} onClick={() => act(t, "ARCHIVE")}>Archive</button>
                    </>
                  ) : <button className={btn} onClick={() => act(t, "RESTORE")}>Restore</button>}
                </span>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className={card}>
        <div className={head}>
          <h2 className={h2}>Address and emergency contact</h2>
          {!editDetails && <button className={btn} onClick={() => setEditDetails(true)}>Edit</button>}
        </div>
        {editDetails ? (
          <DetailsForm base={base} value={p.details} onDone={() => { setEditDetails(false); load(); }} onCancel={() => setEditDetails(false)} />
        ) : (
          <dl className="grid gap-x-6 gap-y-2 px-3 py-3 text-sm sm:grid-cols-2">
            <Item k="Address" v={p.details.address} />
            <Item k="Emergency contact" v={[p.details.emergencyName, p.details.emergencyRelation && `(${p.details.emergencyRelation})`].filter(Boolean).join(" ") || null} />
            <Item k="Emergency phone" v={p.details.emergencyPhone} link={p.details.emergencyPhone ? `tel:${p.details.emergencyPhone}` : undefined} />
            <Item k="Started" v={p.details.startDate ? dmy(p.details.startDate) : null} />
            <Item k="Lobos induction" v={p.details.inductionDate ? dmy(p.details.inductionDate) : null} />
            {p.details.updatedBy && <p className="text-xs text-gray-500 sm:col-span-2">Last changed by {p.details.updatedBy}{p.details.updatedAt ? `, ${when(p.details.updatedAt)}` : ""}</p>}
          </dl>
        )}
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className={card}>
          <div className={head}><h2 className={h2}>On the board</h2><span className="text-xs text-gray-500">Last 2 weeks and next 2 weeks</span></div>
          <div className="max-h-80 divide-y divide-edge/60 overflow-y-auto text-sm">
            {[...upcoming, ...past].length === 0 && <p className="px-3 py-3 text-gray-500">Not on the board in this window.</p>}
            {upcoming.map((d, i) => <DayRow key={`u${i}`} d={d} today={p.today} />)}
            {past.length > 0 && <div className="bg-panel2/50 px-3 py-1 text-[11px] uppercase tracking-wide text-gray-500">Earlier</div>}
            {past.map((d, i) => <DayRow key={`p${i}`} d={d} today={p.today} />)}
          </div>
        </section>
        <section className={card}>
          <div className={head}><h2 className={h2}>Recent sign-ins</h2><Link href="/attendance" className="text-xs text-brand-300 hover:underline">Sign-ins</Link></div>
          <div className="max-h-80 divide-y divide-edge/60 overflow-y-auto text-sm">
            {p.signIns.length === 0 && <p className="px-3 py-3 text-gray-500">No sign-ins yet.</p>}
            {p.signIns.map((s) => (
              <div key={s.id} className="flex items-center justify-between gap-2 px-3 py-2">
                <span className="min-w-0 truncate text-gray-200">{dayName(s.date)} · {s.place}</span>
                <span className="shrink-0 text-xs text-gray-400">{time(s.in)} - {s.out ? time(s.out) : "no sign-out"}{s.status !== "CONFIRMED" ? ` · ${s.status.toLowerCase().replace("_", " ")}` : ""}</span>
              </div>
            ))}
          </div>
        </section>
      </div>

      <section className={card}>
        <div className={head}><h2 className={h2}>SWMS signed</h2></div>
        <div className="divide-y divide-edge/60 text-sm">
          {p.swms.length === 0 && <p className="px-3 py-3 text-gray-500">No SWMS signed on the app yet.</p>}
          {p.swms.map((s) => (
            <div key={s.id} className="flex items-center justify-between gap-2 px-3 py-2">
              <span className="min-w-0 truncate text-gray-200">{s.project} - {s.title} (v{s.version}){s.role === "SUPERVISOR" ? " · as supervisor" : ""}</span>
              <span className="shrink-0 text-xs text-gray-400">{when(s.at)}</span>
            </div>
          ))}
        </div>
      </section>

      {decided.length > 0 && (
        <section className={card}>
          <div className={head}><h2 className={h2}>Photos sent from their phone</h2></div>
          <div className="divide-y divide-edge/60 text-sm">
            {decided.map((s) => (
              <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <a href={`${base}/sent/${s.id}`} target="_blank" rel="noopener noreferrer" className="text-brand-300 hover:underline">{s.forTicket}</a>
                <span className="text-xs text-gray-400">sent {when(s.at)} · {s.statusText}{s.reason ? `: ${s.reason}` : ""}{s.decidedBy ? ` - ${s.decidedBy}` : ""}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className={card}>
        <div className={head}>
          <h2 className={`${h2} inline-flex items-center gap-1.5`}><History size={14} /> Change history</h2>
          <button className={btn} onClick={() => setShowHistory(!showHistory)}>{showHistory ? "Hide" : `Show (${p.history.length})`}</button>
        </div>
        {showHistory && p.views && (
          <div className="border-b border-edge/60 px-3 py-2 text-xs text-gray-400" data-testid="person-views">
            <div className="mb-1 font-semibold text-gray-300">Who opened this page or its photos (only you see this)</div>
            {p.views.length === 0 ? "Nobody yet." : p.views.map((v) => <div key={v.id}>{when(v.at)} · {v.by} · {v.what === "PAGE" ? "the page" : v.what === "FILE" ? "a ticket photo / PDF" : "a photo from their phone"}</div>)}
          </div>
        )}
        {showHistory && (
          <div className="max-h-96 divide-y divide-edge/60 overflow-y-auto text-xs">
            {p.history.length === 0 && <p className="px-3 py-3 text-gray-500">No changes recorded yet.</p>}
            {p.history.map((h) => (
              <div key={h.id} className="px-3 py-1.5 text-gray-300">
                <span className="text-gray-500">{when(h.at)} · {h.by}</span> - {h.what}: {FIELD[h.field] ?? h.field} {h.before ? <><span className="text-gray-500 line-through">{h.before}</span> → </> : ""}{h.after ?? "(blank)"}
              </div>
            ))}
          </div>
        )}
      </section>
    </PageShell>
  );
}

function Item({ k, v, link }: { k: string; v: string | null; link?: string }) {
  return (
    <div>
      <dt className="text-xs text-gray-500">{k}</dt>
      <dd className="whitespace-pre-wrap text-gray-100">{v ? (link ? <a href={link} className="hover:underline">{v}</a> : v) : <span className="text-gray-600">Not recorded</span>}</dd>
    </div>
  );
}

function DayRow({ d, today }: { d: Profile["days"][number]; today: string }) {
  return (
    <div className={`flex items-center justify-between gap-2 px-3 py-2 ${d.date === today ? "bg-brand-600/10" : ""}`}>
      <span className="min-w-0 truncate text-gray-200">{d.date === today ? "Today" : dayName(d.date)} · {d.site}{d.notRunning ? " (not running)" : ""}</span>
      <span className="shrink-0 text-xs text-gray-400">{[d.shift === "NIGHT" ? "Night" : null, d.times, d.role].filter(Boolean).join(" · ")}</span>
    </div>
  );
}

function DetailsForm({ base, value, onDone, onCancel }: { base: string; value: Profile["details"]; onDone: () => void; onCancel: () => void }) {
  const [f, setF] = useState({
    address: value.address ?? "", emergencyName: value.emergencyName ?? "", emergencyPhone: value.emergencyPhone ?? "",
    emergencyRelation: value.emergencyRelation ?? "", startDate: value.startDate ?? "", inductionDate: value.inductionDate ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const res = await apiFetch(base, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(f) });
    setBusy(false);
    if (!res.ok) return setError(await serverErrorMessage(res, "Couldn't save."));
    onDone();
  }
  return (
    <form onSubmit={save} className="space-y-3 p-3">
      <label className="block text-xs text-gray-400">Address<textarea className={input} rows={2} value={f.address} onChange={set("address")} /></label>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-xs text-gray-400">Emergency contact<input className={input} value={f.emergencyName} onChange={set("emergencyName")} /></label>
        <label className="text-xs text-gray-400">Their phone<input className={input} value={f.emergencyPhone} onChange={set("emergencyPhone")} inputMode="tel" /></label>
        <label className="text-xs text-gray-400">Relationship<input className={input} value={f.emergencyRelation} onChange={set("emergencyRelation")} placeholder="e.g. partner" /></label>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs text-gray-400">Started with Lobos<input type="date" className={input} value={f.startDate} onChange={set("startDate")} /></label>
        <label className="text-xs text-gray-400">Lobos induction<input type="date" className={input} value={f.inductionDate} onChange={set("inductionDate")} /></label>
      </div>
      <p className="text-xs text-gray-500">No TFN or bank details - those stay in Xero. Every change is kept in the history.</p>
      {error && <p className="text-xs text-red-400">{error}</p>}
      <div className="flex gap-2">
        <button disabled={busy} className={btnPrimary}>Save</button>
        <button type="button" onClick={onCancel} className="rounded-lg border border-edge px-3.5 py-2 text-sm text-gray-300 hover:bg-panel2">Cancel</button>
      </div>
    </form>
  );
}

// One photo from the worker's phone: confirm it onto one of their tickets (or as a new ticket), or "Not right" with why.
function SentCheck({ s, base, tickets, post }: { s: Sent; base: string; tickets: Ticket[]; post: (url: string, body: unknown, fail: string) => Promise<boolean> }) {
  const [target, setTarget] = useState<string>(s.ticketId ?? (s.kind ? "NEW" : tickets[0]?.id ?? "NEW"));
  const [nt, setNt] = useState({ kind: s.kind ?? "WHITE_CARD", label: "", number: "", issueDate: "", expiryDate: "" });
  const [busy, setBusy] = useState(false);
  const setN = (k: keyof typeof nt) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setNt((x) => ({ ...x, [k]: e.target.value }));
  const url = `${base}/sent/${s.id}`;
  async function confirmIt() {
    setBusy(true);
    await post(url, target === "NEW" ? { action: "CONFIRM", newTicket: nt } : { action: "CONFIRM", ticketId: target }, "Couldn't confirm it.");
    setBusy(false);
  }
  async function reject() {
    const reason = prompt("What's wrong with it? The worker sees this on their phone (e.g. blurry - send it again).");
    if (!reason) return;
    setBusy(true);
    await post(url, { action: "REJECT", reason }, "Couldn't save that.");
    setBusy(false);
  }
  return (
    <div className="flex flex-wrap gap-3 px-3 py-3">
      <a href={url} target="_blank" rel="noopener noreferrer">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt="Ticket photo from the worker's phone" className="h-36 w-auto max-w-[14rem] rounded-lg border border-edge object-cover" />
      </a>
      <div className="min-w-[16rem] flex-1 space-y-2 text-sm">
        <div className="text-gray-200">They said: <span className="font-medium">{s.forTicket}</span> <span className="text-xs text-gray-500">· {when(s.at)}</span></div>
        {s.note && <div className="text-xs text-gray-400">Note: &ldquo;{s.note}&rdquo;</div>}
        <label className="block text-xs text-gray-400">Put it on
          <select className={input} value={target} onChange={(e) => setTarget(e.target.value)}>
            {tickets.map((t) => <option key={t.id} value={t.id}>{t.displayLabel}{t.expiryDate ? ` (expires ${dmy(t.expiryDate)})` : ""}</option>)}
            <option value="NEW">A new ticket…</option>
          </select>
        </label>
        {target === "NEW" && (
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-xs text-gray-400">Ticket<select className={input} value={nt.kind} onChange={setN("kind")}>{TICKET_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            <label className="text-xs text-gray-400">Class / detail<input className={input} value={nt.label} onChange={setN("label")} /></label>
            <label className="text-xs text-gray-400">Card / licence number<input className={input} value={nt.number} onChange={setN("number")} /></label>
            <label className="text-xs text-gray-400">Expires (from the card)<input type="date" className={input} value={nt.expiryDate} onChange={setN("expiryDate")} /></label>
          </div>
        )}
        <div className="flex gap-2">
          <button disabled={busy} className={btnPrimary} onClick={confirmIt}>Confirm</button>
          <button disabled={busy} className={btn} onClick={reject}>Not right</button>
        </div>
      </div>
    </div>
  );
}
