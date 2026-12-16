"use client";

// "Unsigned drafts" on /variations (Ilies, 14 Dec 2026: "yes to all 4") - variation dockets filled in on site that the
// client hasn't signed yet, oldest first. A phone's draft is to read only here: finishing or discarding it stays with the
// supervisor's own link. Office drafts (16 Dec 2026: "New variation docket" - "no supervisors. come from office (alex r)")
// are made, changed and discarded here, on any job of the last 30 days. The owner and the coordinator only (the page shows it to them; the API refuses everyone else). No prices, no
// photos. What's written was typed on a site phone - shown as words, nothing more.
import { useCallback, useEffect, useState } from "react";
import { Building2, Check, ChevronDown, ChevronRight, Link2, PenLine, Plus } from "lucide-react";
import OfficeDocket from "@/components/variations/OfficeDocket";
import { SignLinkBadge, SignLinkSend } from "@/components/variations/SignLinkSend";
import { apiFetch, serverErrorMessage } from "@/lib/apiFetch";
import { hoursText, itemQty, tickLabel } from "@/lib/variations/rules";
import { JOB_CANCELLED, type OfficeDraftDTO, type OfficeDraftListDTO, type OfficeDraftRowDTO } from "@/lib/variations/draftRules";

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`).toLocaleDateString("en-AU", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric" });
const when = (iso: string) => new Date(iso).toLocaleString("en-AU", { timeZone: "Australia/Sydney", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const age = (n: number) => (n === 0 ? "today" : n === 1 ? "1 day" : `${n} days`);

export default function UnsignedDrafts() {
  const [list, setList] = useState<OfficeDraftListDTO | null>(null);
  const [shown, setShown] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // "Send to client to sign" from the office (Ilies, 16 Dec 2026: "myself and alex") - tick drafts of one project, sign, link.
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  // The office's own docket form: "new", an office draft's id, or closed.
  const [editing, setEditing] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const load = useCallback(async (after: string | null) => {
    setBusy(true); setError(null);
    const r = await apiFetch(`/api/variations/drafts${after ? `?after=${after}` : ""}`);
    setBusy(false);
    if (!r.ok) return setError(await serverErrorMessage(r, "Couldn't load the unsigned drafts."));
    const j = (await r.json()) as OfficeDraftListDTO;
    setList((x) => (after && x ? { ...j, rows: [...x.rows, ...j.rows.filter((n) => !x.rows.some((o) => o.id === n.id))] } : j));
  }, []);
  useEffect(() => { setShown(window.location.hash === "#unsigned-drafts"); load(null); }, [load]);

  if (!list && !error) return null;
  const Arrow = shown ? ChevronDown : ChevronRight;
  const rows = list?.rows ?? [];
  const withClient = (d: OfficeDraftRowDTO) => d.signLink?.state === "WITH_CLIENT";
  const pickedRows = rows.filter((r) => picked.includes(r.id));
  const key = pickedRows[0]?.projectKey ?? null;
  const stopPicking = () => { setPicking(false); setPicked([]); };
  const reload = () => { stopPicking(); setOpenId(null); load(null); };
  const closeForm = (message: string | null) => { setEditing(null); setDone(message); reload(); };
  async function discard(d: OfficeDraftRowDTO) {
    if (!window.confirm(`Discard the office draft for ${d.project} (${day(d.day)})? It comes off the list (it's kept, not deleted).`)) return;
    const r = await apiFetch(`/api/variations/office/variation/drafts/${d.id}/discard`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version: d.version }) });
    if (!r.ok) return setError(await serverErrorMessage(r, "Couldn't discard it - try again."));
    setDone("Draft discarded."); reload();
  }
  if (editing) {
    return (
      <section id="unsigned-drafts" className="mb-4 overflow-hidden rounded-xl border border-edge bg-panel pb-2">
        <OfficeDocket draftId={editing === "new" ? null : editing} onClose={closeForm} />
      </section>
    );
  }
  return (
    <section id="unsigned-drafts" className="mb-4 overflow-hidden rounded-xl border border-edge bg-panel">
      <button className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-semibold text-gray-100 hover:bg-panel2/60" aria-expanded={shown} onClick={() => setShown((s) => !s)}>
        <Arrow size={16} className="text-gray-400" /> Unsigned drafts
        {list && <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${list.total ? "bg-amber-500 text-black" : "bg-panel2 text-gray-400"}`}>{list.total}</span>}
        {!!list?.rows.length && <span className="ml-auto text-xs font-normal text-gray-500">oldest: {age(list.rows[0].ageDays)}</span>}
      </button>
      {error && <p className="px-4 pb-3 text-sm text-red-400">{error}</p>}
      {done && <p className="px-4 pb-3 text-sm text-emerald-300">✓ {done}</p>}
      {shown && list && (
        <div className="border-t border-edge/60">
          {list.officeDrafts && !picking && (
            <div className="px-4 pt-3"><button className="flex items-center gap-2 rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-500" onClick={() => { setDone(null); setEditing("new"); }} data-testid="office-new-docket"><Plus size={16} /> New variation docket</button>
              <p className="mt-1 text-xs text-gray-500">Fill one in here for any job from today or the last 30 days - prepared in the office, no supervisor.</p></div>
          )}
          <p className="px-4 pt-3 text-xs text-gray-500">Filled in on site or in the office, waiting for the client&apos;s signature. The supervisor finishes and sends it from their own link{list.signLinks ? ", or you send it to the client to sign" : " - to read only here"}.</p>
          {list.signLinks && list.rows.length > 0 && !picking && (
            <div className="px-4 pt-2"><button className="flex items-center gap-2 rounded-lg border border-brand-500/50 px-3 py-2 text-sm font-semibold text-brand-200 hover:bg-panel2" onClick={() => setPicking(true)}><Link2 size={16} /> Send to client to sign</button></div>
          )}
          {picking && <p className="mx-4 mt-2 rounded-lg bg-brand-600/10 px-3 py-2 text-xs text-brand-200">Tick the dockets for one project, then make the link below - no Lobos signature from the office.</p>}
          {list.rows.length === 0 ? <p className="px-4 py-3 text-sm text-gray-500">None - every docket started has been signed or discarded.</p> : (
            <ul className="mt-2 divide-y divide-edge/60">
              {list.rows.map((d) => (
                <li key={d.id}>
                  {picking && (
                    <button type="button" aria-pressed={picked.includes(d.id)} disabled={withClient(d) || (!!key && key !== d.projectKey)}
                      onClick={() => setPicked((xs) => (xs.includes(d.id) ? xs.filter((x) => x !== d.id) : [...xs, d.id]))}
                      className="flex w-full items-center gap-2 px-4 pt-3 text-left text-xs text-gray-200 disabled:opacity-40">
                      <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border ${picked.includes(d.id) ? "border-brand-400 bg-brand-500 text-white" : "border-gray-500"}`}>{picked.includes(d.id) && <Check size={14} />}</span>
                      {withClient(d) ? "Already with the client" : key && key !== d.projectKey ? "Another project" : "Put on the link"}
                    </button>
                  )}
                  <button className="w-full px-4 py-3 text-left hover:bg-panel2/60" aria-expanded={openId === d.id} onClick={() => setOpenId((x) => (x === d.id ? null : d.id))}>
                    <Head d={d} />
                  </button>
                  {d.office && list.officeDrafts && !picking && !withClient(d) && (
                    <div className="-mt-1 flex gap-3 px-4 pb-3 text-sm">
                      <button className="font-semibold text-brand-300 hover:underline" onClick={() => { setDone(null); setEditing(d.id); }}>Open and change</button>
                      <button className="text-gray-400 hover:underline" onClick={() => discard(d)}>Discard</button>
                    </div>
                  )}
                  {d.signLink && <div className="px-4 pb-3 -mt-2"><SignLinkBadge s={d.signLink} cancelEndpoint={list.signLinks ? `/api/variations/sign-links/${d.signLink.requestId}/cancel` : null} onCancelled={reload} /></div>}
                  {openId === d.id && <ReadDraft id={d.id} />}
                </li>
              ))}
            </ul>
          )}
          {picking && (
            <div className="border-t border-edge/60 p-4">
              <SignLinkSend endpoint="/api/variations/sign-links" picks={pickedRows.map((r) => ({ id: r.id, version: r.version, label: `${r.project} - ${day(r.day)} (${r.supervisor})` }))}
                signer={list.signer ?? "You"} office defaultPosition="" onClose={stopPicking} onDone={reload} />
            </div>
          )}
          {list.next && <button className="w-full border-t border-edge/60 px-4 py-3 text-sm text-brand-300 hover:underline disabled:opacity-50" disabled={busy} onClick={() => load(list.next)}>Show more ({list.total - list.rows.length})</button>}
        </div>
      )}
    </section>
  );
}

function Head({ d }: { d: OfficeDraftRowDTO }) {
  return (
    <span className="flex items-start gap-3">
      {d.office ? <Building2 size={14} className="mt-1 shrink-0 text-sky-300" /> : <PenLine size={14} className="mt-1 shrink-0 text-amber-300" />}
      <span className="min-w-0 flex-1 break-words">
        <span className="block text-sm font-semibold text-gray-100">{d.project}</span>
        <span className="block text-xs text-gray-400">{day(d.day)}{d.night ? " (night)" : ""} · {d.supervisor}{d.standIn ? " (hand-over)" : ""}</span>
        <span className="block text-xs text-gray-500">Started {when(d.startedAt)} · last saved {when(d.savedAt)}{d.savedBy !== d.supervisor ? ` by ${d.savedBy}` : ""}</span>
        <span className="block text-xs text-gray-300">{d.summary}</span>
      </span>
      <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${d.ageDays >= 3 ? "bg-amber-500/20 text-amber-200" : "bg-panel2 text-gray-400"}`}>{age(d.ageDays)}</span>
    </span>
  );
}

function ReadDraft({ id }: { id: string }) {
  const [d, setD] = useState<OfficeDraftDTO | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    apiFetch(`/api/variations/drafts/${id}`).then(async (r) => {
      if (!r.ok) { const e = await serverErrorMessage(r, "Couldn't open it."); if (live) setError(e); return; }
      const j = await r.json();
      if (live) setD(j.draft);
    });
    return () => { live = false; };
  }, [id]);
  if (error) return <p className="px-4 pb-3 text-sm text-amber-300">{error}</p>;
  if (!d) return <p className="px-4 pb-3 text-sm text-gray-500">Loading...</p>;
  const line = (label: string, value: string | null) => (value ? <><dt className="text-gray-500">{label}</dt><dd className="whitespace-pre-wrap break-words text-gray-200">{value}</dd></> : null);
  return (
    <div className="space-y-3 bg-panel2/40 px-4 pb-4 pt-3 text-sm">
      {d.jobCancelled && <p className="text-amber-300">{JOB_CANCELLED} The docket can still be signed and sent.</p>}
      <dl className="grid grid-cols-[6.5rem_1fr] gap-y-1">
        {line("Job #", d.job.jobNo)}{line("Address", d.job.address)}{line("Client", d.job.client)}
        {line("For", d.ticks.map(tickLabel).join(", "))}{line("Other", d.otherText)}
        {line("Replaces", d.replaces)}{line("Note", d.note)}
        {line("Client's name", [d.customerName, d.customerPosition].filter(Boolean).join(", "))}
        {line("Photos", d.photos ? `${d.photos} - they show on the docket once it's signed` : null)}
      </dl>
      {d.tasks.length > 0 && (
        <div>
          <h3 className="mb-1 text-xs font-semibold text-gray-400">Variation works{d.hours ? ` - ${hoursText(d.hours)}` : ""}</h3>
          <ul className="space-y-1.5">{d.tasks.map((t, i) => (
            <li key={i} className="rounded-lg border border-edge/60 px-3 py-2">
              <span className="block whitespace-pre-wrap break-words text-gray-200">{t.description || "No description yet"}</span>
              <span className="block text-xs text-gray-500">{[t.men ? `${t.men} ${t.men === 1 ? "man" : "men"}` : "", t.start || t.finish ? `${t.start ?? "?"} - ${t.finish ?? "?"}` : "", t.hours != null ? `${hoursText(t.hours)}${t.edited ? " (typed)" : ""}` : ""].filter(Boolean).join(" · ") || "No times yet"}</span>
            </li>))}
          </ul>
        </div>
      )}
      {d.items.length > 0 && (
        <div>
          <h3 className="mb-1 text-xs font-semibold text-gray-400">Loads / equipment / materials</h3>
          <ul className="space-y-1">{d.items.map((x, i) => <li key={i} className="break-words text-gray-200">{[itemQty(x.quantity, x.unit), x.type].filter(Boolean).join(" · ") || "Not filled in yet"}{x.comment ? <span className="text-gray-500"> - {x.comment}</span> : null}</li>)}</ul>
        </div>
      )}
    </div>
  );
}
