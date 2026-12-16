"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { Check, ChevronLeft, Loader2, Plus, Save, Send, X } from "lucide-react";
import MediaUpload from "./MediaUpload";
import SignaturePad from "./SignaturePad";
import VariationDrafts from "./VariationDrafts";
import { serverErrorMessage } from "@/lib/apiFetch";
import { mediaIdOf, mediaRef } from "@/lib/media/rules";
import { JOB_CANCELLED, tidyHidden, type DraftOpenDTO } from "@/lib/variations/draftRules";
import { DRAFT_WITH_CLIENT } from "@/lib/variations/signLinkRules";
import { ASK_CHANGE, signedMark } from "@/lib/variations/signedMark";
import { LIMITS, LOADS, MATERIAL_SUGGESTIONS, TICKS, UNITS, docketNo, hoursText, itemQty, spanHours, taskHours, tickLabel, type LinkDocketDTO, type LinkViewDTO } from "@/lib/variations/rules";

// The Variation / Day docket on a supervisor's phone (Ilies, 25 Nov 2026) - his paper docket, top to bottom: the job
// (project details filled in), the ticks, the variation works (hours worked out from the times and men - and editable),
// the equipment / tool / materials / waste rows, photos, then the client signs with a finger, then the supervisor.
// Send stays off until the client has signed. The number (V-0001 ...) comes back on Send. A sent docket can't be
// changed - a correction is a new docket that says which one it replaces. No prices anywhere: the office prices it.
// Drafts (Ilies, 14 Dec 2026): when the client isn't there it's saved as a draft - however incomplete, as many as they
// like - and opened, finished, signed and sent on any later day. Signatures are never saved: both sign at the end. What's
// typed is also kept in this tab until it's saved or sent, so a reload, a wrong tap or a lost signal loses nothing.
// Once the client has signed, changing anything they signed asks first and clears both signatures (Ilies, 14 Dec 2026).
// Mobile-first: one column, big tap targets, everything reachable with a thumb.

const input = "w-full rounded-xl border border-edge bg-panel2 px-3 py-3 text-base text-gray-200 placeholder:text-gray-500 focus:outline-none focus:ring-2 focus:ring-brand-500/40 focus:border-brand-500";
const primary = "flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-4 text-base font-semibold text-white disabled:opacity-40";
const secondary = "flex w-full items-center justify-center gap-2 rounded-xl border border-edge bg-panel px-4 py-3.5 text-base font-semibold text-gray-200 active:bg-panel2";
const card = "rounded-2xl border border-edge bg-panel p-4";
const h2 = "mb-2 text-base font-semibold text-gray-100";

type Task = { key: number; description: string; men: string; start: string; finish: string; hours: string; edited: boolean };
type Item = { key: number; quantity: string; unit: string; type: string; comment: string };
let nextKey = 1;
const blankTask = (): Task => ({ key: nextKey++, description: "", men: "", start: "", finish: "", hours: "", edited: false });
const blankItem = (): Item => ({ key: nextKey++, quantity: "", unit: "M3", type: "", comment: "" });
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`).toLocaleDateString("en-AU", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric" });
const when = (iso: string) => new Date(iso).toLocaleString("en-AU", { timeZone: "Australia/Sydney", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
// What's on the form - all a draft keeps (never a signature).
type Form = {
  jobId: string; ticks: string[]; otherText: string; tasks: Task[]; items: Item[]; note: string; photos: string[]; replaces: string;
  customerName: string; customerPosition: string; lobosPosition: string;
};
// One opening of the form: a new docket (draft null) or a saved draft. `seen` = the draft version the phone loaded;
// `formKey` = this form's own mark (lib/variations/draftRules.ts formKeyOf); `saved` = what the server has, to know if
// anything isn't saved yet.
export type Open = { draft: DraftOpenDTO | null; seen: number; formKey: string; form: Form; saved: string };
export const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`);
// The words on a form as one line, to tell if anything changed (a list, so the order never matters; blank rows don't count).
export const shape = (f: Form) => JSON.stringify([
  f.jobId, f.ticks, f.otherText, f.note, f.photos, f.replaces, f.customerName, f.customerPosition, f.lobosPosition,
  f.tasks.filter(usedTask).map((t) => [t.description, t.men, t.start, t.finish, t.hours, t.edited]), f.items.filter(usedItem).map((x) => [x.quantity, x.unit, x.type, x.comment]),
]);
const usedTask = (t: Task) => !!(t.description.trim() || t.start || t.finish || t.men || (t.edited && t.hours));
const usedItem = (x: Item) => !!(x.type.trim() || x.quantity || x.comment.trim());
export const blankForm = (jobId: string): Form => ({ jobId, ticks: [], otherText: "", tasks: [blankTask()], items: [], note: "", photos: [], replaces: "", customerName: "", customerPosition: "", lobosPosition: "Site supervisor" });
const str = (n: number | null) => (n === null ? "" : String(n));
function formOf(d: DraftOpenDTO, loads: boolean): Form {
  const c = d.content;
  return {
    jobId: d.job.id, ticks: c.ticks, otherText: c.otherText, note: c.note, photos: c.photoIds.map(mediaRef), replaces: c.replaces ? docketNo(c.replaces) : "",
    customerName: c.customerName, customerPosition: c.customerPosition, lobosPosition: c.lobosPosition,
    tasks: c.tasks.length ? c.tasks.map((t) => ({ key: nextKey++, description: t.description, men: str(t.men), start: t.start ?? "", finish: t.finish ?? "", hours: str(t.hours), edited: t.hours !== null })) : [blankTask()],
    // The rows changed kind since it was saved (VARIATION_ITEMS): keep the words, never turn "5 m3" into "5 loads".
    items: c.items.map((x) => (x.unit === LOADS) === loads
      ? { key: nextKey++, quantity: str(x.quantity), unit: x.unit, type: x.type, comment: x.comment }
      : { key: nextKey++, quantity: "", unit: loads ? LOADS : "M3", type: x.type, comment: [x.quantity !== null ? `was ${itemQty(x.quantity, x.unit)}` : "", x.comment].filter(Boolean).join(" - ").slice(0, LIMITS.comment) }),
  };
}
export const opened = (d: DraftOpenDTO, loads: boolean): Open => { const form = formOf(d, loads); return { draft: d, seen: d.version, formKey: newKey(), form, saved: shape(form) }; };

// What's typed and not saved yet, kept in this browser tab only (as the incident form does) - never a signature. `who` = the
// person's id (VDR-008: two people can share a name); it goes as soon as someone else opens a form in this tab.
const SLOT = "lobos-variation-form";
type Kept = { v: 1; who: string; draftId: string | null; seen: number; formKey: string; form: Form };
function keptForm(who: string): Kept | null {
  try {
    const k = JSON.parse(window.sessionStorage.getItem(SLOT) ?? "null") as Kept | null;
    return k && k.v === 1 && k.who === who && k.form && Array.isArray(k.form.tasks) && Array.isArray(k.form.items) ? k : null;
  } catch { return null; }
}
const forgetOthers = (who: string) => { if (!keptForm(who)) keep(null); };
const keep = (k: Kept | null) => { try { if (k) window.sessionStorage.setItem(SLOT, JSON.stringify(k)); else window.sessionStorage.removeItem(SLOT); } catch { /* full or off - typing still works */ } };
const decimals = (v: string, max: number) => v.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1").slice(0, max);
const calcOf = (t: Task) => taskHours({ men: t.men ? Number(t.men) : null, start: t.start, finish: t.finish });

export default function VariationDocketScreen({ api, onHome }: { api: string; onHome: () => void }) {
  const [view, setView] = useState<LinkViewDTO | null>(null);
  const [dead, setDead] = useState<string | null>(null);
  const [form, setForm] = useState<Open | null>(null); // the docket on the screen - null = the list
  const [opening, setOpening] = useState<string | null>(null);
  const [left, setLeft] = useState<Kept | null>(null); // typed earlier in this tab and never saved
  const [done, setDone] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(0);
  const [stale, setStale] = useState<"loading" | "failed" | null>(null); // the list behind a save, send or discard, until it's read again
  const load = useCallback(async (again = false) => {
    const r = await fetch(`${api}/variation`).catch(() => null);
    if (again && (!r || !r.ok)) return setStale("failed");
    if (!r || !r.ok) return setDead(r ? await serverErrorMessage(r, "Variation dockets aren't available on this link.") : "No signal - try again.");
    const v = (await r.json()) as LinkViewDTO;
    setView(v); setLoaded((n) => n + 1); setStale(null); setLeft(keptForm(v.personId));
  }, [api]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { window.scrollTo({ top: 0, behavior: "instant" }); }, [form?.formKey]); // the list and the form each open at the top

  if (dead) return <div className={`${card} text-center text-sm text-gray-300`}>{dead}</div>;
  if (!view) return <div className="py-16 text-center text-gray-500"><Loader2 className="mx-auto animate-spin" /></div>;
  const loads = view.itemMode === "LOADS";
  const show = (o: Open) => { forgetOthers(view.personId); setDone(null); setProblem(null); setForm(o); };
  const toList = (message: string | null) => { keep(null); setDone(message); setForm(null); refresh(); };
  // Read the list again after a change. No signal now doesn't undo it - the message stays and they can try again.
  const refresh = async () => { setStale("loading"); await load(true); };
  // A saved draft, as the server has it now - or why it can't be opened.
  async function fetchDraft(id: string): Promise<DraftOpenDTO | null> {
    setOpening(id); setProblem(null); setDone(null);
    const r = await fetch(`${api}/variation/drafts/${id}`).catch(() => null);
    setOpening(null);
    if (!r) { setProblem("No signal - try again."); return null; }
    if (!r.ok) { setProblem(await serverErrorMessage(r, "Couldn't open that draft - try again.")); refresh(); return null; }
    return ((await r.json()) as { draft: DraftOpenDTO }).draft;
  }
  const startNew = () => {
    if (left && !window.confirm("You have a docket you were filling in and didn't save. Start a new one and lose it?")) return;
    const f = blankForm(view.jobs.length === 1 ? view.jobs[0].id : "");
    show({ draft: null, seen: 0, formKey: newKey(), form: f, saved: shape(f) });
  };
  const openDraft = async (id: string) => {
    if (left && left.draftId !== id && !window.confirm("You have a docket you were filling in and didn't save. Open this one and lose it?")) return;
    const d = await fetchDraft(id);
    if (d) show(opened(d, loads));
  };
  // Carry on with what was typed: the draft's job comes from the server, the words from this phone, and the version it was
  // loaded at - so a change made on another phone since is still noticed.
  const carryOn = async (k: Kept) => {
    const form = { ...k.form, tasks: k.form.tasks.map((t) => ({ ...t, key: nextKey++ })), items: k.form.items.map((x) => ({ ...x, key: nextKey++ })) };
    if (!k.draftId) return show({ draft: null, seen: 0, formKey: k.formKey, form, saved: shape(blankForm("")) });
    const d = await fetchDraft(k.draftId);
    if (d) show({ draft: d, seen: k.seen, formKey: k.formKey, form, saved: shape(formOf(d, loads)) });
  };
  if (form) {
    return <DocketForm key={form.formKey} api={api} view={view} open={form} problem={problem} onCancel={() => toList(null)} onReopen={openDraft}
      onSaved={() => toList("Draft saved - waiting for the client's signature. It's in your drafts below.")}
      onSent={(number, already) => toList(already ? `That docket has already been sent - it's ${number}. The office has it. Changed something since? Do a new docket and say it replaces ${number}.` : `Sent - ${number}. The office has it.`)} />;
  }
  const full = view.sentToday >= view.perDay;
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold text-gray-100">Variation docket</h1>
      <p className="text-sm text-gray-400">Extra work, labour hire, materials, rubbish removal or tool hire the client asked for. Fill it in, the client signs on your phone, then you sign. No prices - the office prices it.</p>
      {done && <div className="rounded-xl bg-emerald-500/15 px-4 py-3 text-sm text-emerald-300">✓ {done}</div>}
      {problem && <div className="rounded-xl bg-red-900/30 px-4 py-3 text-sm text-red-300">{problem}</div>}
      {left && (
        <div className={`${card} border-sky-500/50`}>
          <p className="text-sm text-gray-200">You were filling in a docket and it wasn&apos;t saved. It&apos;s still on this phone.</p>
          <button className={`${primary} mt-3`} disabled={!!opening} onClick={() => carryOn(left)}>{opening ? <Loader2 size={18} className="animate-spin" /> : null} Carry on with it</button>
          <button className="mt-1 min-h-[2.75rem] w-full text-sm text-gray-400" onClick={() => { if (window.confirm("Lose what you typed?")) { keep(null); setLeft(null); } }}>I don&apos;t need it</button>
        </div>
      )}
      {view.jobs.length === 0 ? (
        <div className={`${card} text-sm text-gray-300`}>You haven&apos;t been on a job today or in the last two days, so there&apos;s nothing to do a docket for. If that&apos;s wrong, call the office.</div>
      ) : (
        <>
          {full && <div className={`${card} text-sm text-amber-300`}>That&apos;s {view.perDay} dockets sent today - call the office. You can still save drafts.</div>}
          <button className={primary} onClick={startNew}><Plus size={20} /> New docket</button>
          <p className="text-center text-sm text-gray-400">Client not here? Fill it in, save a draft and get it signed later.</p>
        </>
      )}
      {stale === "failed" ? (
        <button className={secondary} onClick={refresh}>Couldn&apos;t load your drafts - tap to try again</button>
      ) : stale ? (
        <div className="py-6 text-center text-gray-500"><Loader2 className="mx-auto animate-spin" /></div>
      ) : <VariationDrafts key={loaded} api={api} first={view.drafts} opening={opening} onOpen={openDraft} onDiscarded={() => { setDone("Draft discarded."); refresh(); }}
        signLinks={view.signLinks} signer={view.lobosName} onChanged={refresh} />}
      <section>
        <h2 className={h2}>Sent from this link</h2>
        {view.sent.length === 0 ? <p className="text-sm text-gray-500">None in the last week.</p> : (
          <div className="space-y-3">{view.sent.map((d) => <SentCard key={d.id} d={d} />)}</div>
        )}
        <p className="mt-2 text-xs text-gray-500">Sent dockets can&apos;t be changed. To fix one, do a new docket and pick the one it replaces.</p>
      </section>
      <button className={secondary} onClick={onHome}><ChevronLeft size={18} /> Back to the site page</button>
    </div>
  );
}

function SentCard({ d }: { d: LinkDocketDTO }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={card}>
      <button className="flex w-full items-start justify-between gap-3 text-left" onClick={() => setOpen((o) => !o)}>
        <span className="min-w-0">
          <span className="block font-semibold text-gray-100">{d.number} · {d.project}</span>
          <span className="block text-sm text-gray-400">{day(d.day)} · signed by {d.customerName}{d.replaces ? ` · replaces ${d.replaces}` : ""}</span>
        </span>
        <span className="shrink-0 text-xs text-gray-500">{when(d.sentAt)}</span>
      </button>
      {open && (
        <div className="mt-3 space-y-2 border-t border-edge/60 pt-3 text-sm text-gray-300">
          <p className="text-gray-400">{d.ticks.map(tickLabel).join(" · ")}</p>
          {d.tasks.map((t) => (
            <p key={`t${t.n}`}><span className="text-gray-500">Task {t.n}:</span> {t.description}{t.men ? ` · ${t.men} men` : ""}{t.start ? ` · ${t.start}-${t.finish}` : ""}{t.hours != null ? ` · ${hoursText(t.hours)}` : ""}</p>
          ))}
          {d.items.map((x) => (
            <p key={`i${x.n}`}><span className="text-gray-500">Item:</span> {x.quantity != null ? `${itemQty(x.quantity, x.unit)} ` : ""}{x.type}{x.comment ? ` - ${x.comment}` : ""}</p>
          ))}
          {d.photos > 0 && <p className="text-gray-500">{d.photos} photo{d.photos === 1 ? "" : "s"}</p>}
        </div>
      )}
    </div>
  );
}

// office: the same form in the office (Ilies, 16 Dec 2026: the owner and Alex, any job of the last 30 days, "no supervisors.
// come from office (alex r)") - no signing here: it's saved as a draft and sent to the client to sign from the unsigned list.
export function DocketForm({ api, view, open, problem, onCancel, onReopen, onSaved, onSent, office = false }: {
  api: string; view: LinkViewDTO; open: Open; problem: string | null; onCancel: () => void; onReopen: (id: string) => void; onSaved: () => void; onSent: (number: string, already: boolean) => void; office?: boolean;
}) {
  const { draft, form: start } = open;
  // A draft whose job is past the days a docket can be started for stays on that job.
  const jobs = draft?.jobLocked ? [draft.job] : draft && !view.jobs.some((j) => j.id === draft.job.id) ? [draft.job, ...view.jobs] : view.jobs;
  const [jobId, putJobId] = useState(start.jobId);
  const job = jobs.find((j) => j.id === jobId) ?? null;
  const [find, setFind] = useState(""); // the office's long job list: type to narrow it
  const shownJobs = find.trim() ? jobs.filter((j) => j.id === jobId || j.label.toLowerCase().includes(find.trim().toLowerCase())) : jobs;
  const [ticks, putTicks] = useState<string[]>(start.ticks);
  const [otherText, putOtherText] = useState(start.otherText);
  const [tasks, putTasks] = useState<Task[]>(start.tasks);
  const [items, putItems] = useState<Item[]>(start.items);
  const [note, putNote] = useState(start.note);
  const [photos, putPhotos] = useState<string[]>(start.photos);
  const [uploading, setUploading] = useState(false);
  const [replaces, putReplaces] = useState(start.replaces);
  const [customerName, putCustomerName] = useState(start.customerName);
  const [customerPosition, putCustomerPosition] = useState(start.customerPosition);
  const [customerSig, setCustomerSig] = useState<string | null>(null);
  const [lobosPosition, setLobosPosition] = useState(start.lobosPosition);
  const [lobosSig, setLobosSig] = useState<string | null>(null);

  // Once the client has signed, anything they signed can't change under their signature (Ilies, 14 Dec 2026). Every box
  // above goes through `ifAllowed`: with no client's signature it just changes; with one, NOTHING changes until the person
  // taps "Change it", which clears both signatures first. "Keep it" drops the change - the box still shows what was signed.
  // The supervisor's own position and signature aren't part of it. `clientSigned` is a ref so an upload that finishes late
  // sees the signature too; `signed` is the mark of what was on the screen when the client lifted the pen (signedMark.ts).
  const clientSigned = useRef(false);
  const [signed, setSigned] = useState<string | null>(null);
  const [pads, setPads] = useState(0); // a new number = two fresh, empty pads
  const [waiting, setWaiting] = useState<(() => void)[]>([]);
  const ifAllowed = (change: () => void) => {
    if (!clientSigned.current) return change();
    (document.activeElement as HTMLElement | null)?.blur?.(); // the keyboard goes away, so nothing more is typed behind the question
    setWaiting((w) => [...w, change]);
  };
  const guarded = <T,>(put: Dispatch<SetStateAction<T>>) => (v: SetStateAction<T>) => ifAllowed(() => put(v));
  const setJobId = guarded(putJobId), setTicks = guarded(putTicks), setOtherText = guarded(putOtherText), setTasks = guarded(putTasks), setItems = guarded(putItems);
  const setNote = guarded(putNote), setPhotos = guarded(putPhotos), setReplaces = guarded(putReplaces), setCustomerName = guarded(putCustomerName), setCustomerPosition = guarded(putCustomerPosition);
  const signClient = (png: string | null) => { clientSigned.current = !!png; setCustomerSig(png); setSigned(png ? signedMark(content(jobId)) : null); };
  const clearSignatures = () => { signClient(null); setLobosSig(null); setPads((n) => n + 1); };
  const keepIt = () => setWaiting([]);
  const changeIt = () => { const changes = waiting; clearSignatures(); setWaiting([]); for (const change of changes) change(); };
  const [doing, setDoing] = useState<"send" | "save" | null>(null);
  const busy = doing !== null;
  const [formKey, setFormKey] = useState(open.formKey); // this form's own mark; a new one when the server can't use it (VDR-006)
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);

  // Not saved yet? Keep it in this tab as it's typed, and warn before the page is left.
  const form: Form = { jobId, ticks, otherText, tasks, items, note, photos, replaces, customerName, customerPosition, lobosPosition };
  const formJson = JSON.stringify(form);
  const unsaved = shape(form) !== open.saved;
  useEffect(() => {
    if (unsaved) keep({ v: 1, who: view.personId, draftId: open.draft?.id ?? null, seen: open.seen, formKey, form: JSON.parse(formJson) as Form });
    else keep(null);
  }, [formJson, unsaved, open, formKey, view.personId]);
  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);
  const back = () => { if (!unsaved || window.confirm("You haven't saved this. Leave and lose what you changed?")) onCancel(); };

  const setTask = (key: number, p: Partial<Task>) => setTasks((ts) => ts.map((t) => (t.key === key ? { ...t, ...p } : t)));
  const setItem = (key: number, p: Partial<Item>) => setItems((xs) => xs.map((x) => (x.key === key ? { ...x, ...p } : x)));
  const hoursOf = (t: Task) => (t.edited ? (t.hours === "" ? null : Number(t.hours)) : calcOf(t));
  const filledTasks = tasks.filter(usedTask);
  const filledItems = items.filter(usedItem);
  const loads = view.itemMode === "LOADS";
  const sameJob = useMemo(() => view.sent.filter((d) => job && d.project === job.projectName), [view.sent, job]);

  // What still stops Send - in the order the screen asks for it.
  // With the client on a "Send to client to sign" link (16 Dec 2026): read only here until the link is cancelled or answered.
  const withClient = draft?.signLink?.state === "WITH_CLIENT";
  const missing = withClient ? DRAFT_WITH_CLIENT : view.sentToday >= view.perDay ? `That's ${view.perDay} dockets sent today - save a draft, or call the office.`
    : !job ? "Pick the job."
    : !ticks.length ? "Tick what the docket is for."
    : ticks.includes("OTHER") && otherText.trim().length < 2 ? "Say what \"Other\" is."
    : !filledTasks.length && !filledItems.length ? (loads ? "Add a task, or the loads taken away." : "Add a task, or the equipment / materials used.")
    : filledTasks.some((t) => t.description.trim().length < 2) ? "Describe the work on each task."
    : filledTasks.some((t) => (!!t.start) !== (!!t.finish)) ? "Put both the start and the finish on each task (or neither)."
    : loads && filledItems.some((x) => !/^[1-9][0-9]*$/.test(x.quantity)) ? "Say how many loads on each load row."
    : filledItems.some((x) => !x.type.trim()) ? (loads ? "Say the material type on each load row." : "Say what each equipment / materials row is.")
    : uploading ? "Wait for the photos to finish sending."
    : customerName.trim().length < 2 ? "The client's name."
    : !customerSig ? "The client needs to sign."
    : !lobosSig ? "Sign it yourself (Lobos sign-off)."
    : null;

  async function send() {
    if (missing || !job) return;
    const r = await post("send", `${api}/variation`, { ...content(job.id), customerSignature: customerSig, signedMark: signed, lobosSignature: lobosSig, draftId: draft?.id ?? null, draftVersion: open.seen });
    if (r) onSent(((await r.json()) as { docket: LinkDocketDTO }).docket.number, false);
  }

  // "Save draft": whatever is filled in - only the job is needed. The signatures stay here and are never sent.
  async function saveDraft() {
    if (!job || uploading || busy) return;
    if ((customerSig || lobosSig) && !window.confirm("Signatures aren't saved in a draft. You'll both sign again when you finish it. Save the draft?")) return;
    const r = await post("save", `${api}/variation/drafts${draft ? `/${draft.id}` : ""}`, { ...content(job.id), version: open.seen });
    if (r) onSaved();
  }

  // Everything on the form but the signatures. Hidden characters that came with pasted words are taken out, so nothing a
  // person can't see stops a save.
  const content = (forJob: string) => ({
    jobId: forJob, formKey, ticks, otherText: tidyHidden(otherText), note: tidyHidden(note), photoIds: photos.map((p) => mediaIdOf(p)).filter(Boolean),
    tasks: filledTasks.map((t) => ({ description: tidyHidden(t.description), men: t.men ? Number(t.men) : null, start: t.start || null, finish: t.finish || null, hours: t.edited ? (t.hours === "" ? null : Number(t.hours)) : null })),
    items: filledItems.map((x) => ({ quantity: x.quantity === "" ? null : Number(x.quantity), unit: x.unit, type: tidyHidden(x.type), comment: tidyHidden(x.comment) })),
    customerName: tidyHidden(customerName), customerPosition: tidyHidden(customerPosition), lobosPosition: tidyHidden(lobosPosition), replaces: replaces || null,
  });
  // null = it didn't go: the words say why, and everything typed is still on the screen.
  async function post(what: "send" | "save", url: string, body: object, again = false): Promise<Response | null> {
    setDoing(what); setError(null); setConflict(false);
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    setDoing(null);
    if (r?.ok) return r;
    if (!r) { setError(`Couldn't ${what} - no signal? Nothing was lost - try again.`); return null; }
    const j = (await r.clone().json().catch(() => ({}))) as { conflict?: boolean; sent?: string; resign?: boolean; newKey?: boolean };
    // VDR-006: the draft this form made is gone (discarded on another phone): a new mark, and straight on as a new one.
    if (j.newKey && !again) { const fresh = newKey(); setFormKey(fresh); return post(what, url, { ...body, formKey: fresh }, true); }
    if (j.resign) clearSignatures(); // the server says it isn't what the client signed: both sign again
    if (j.sent) { onSent(j.sent, true); return null; } // it got through before (the reply was lost), or from another phone
    setConflict(!!j.conflict);
    setError(await serverErrorMessage(r, `Couldn't ${what} - try again.`));
    return null;
  }

  return (
    <div className="space-y-4 pb-24">
      <button onClick={back} className="flex items-center gap-1 py-2 text-sm text-gray-400"><ChevronLeft size={16} /> Back - nothing is sent</button>
      <h1 className="text-xl font-semibold text-gray-100">{draft ? "Variation docket - draft" : "New variation docket"}{office ? " (office)" : ""}</h1>
      <p className="rounded-xl bg-amber-500/10 px-4 py-3 text-sm text-amber-200" data-testid={office ? "office-form-note" : undefined}>
        {office ? <>Prepared in the office by {draft?.startedBy ?? view.lobosName}. Any job from today or the last 30 days. Save it, then send it to the client to sign from Unsigned drafts - no Lobos signature from the office.</>
          : draft ? <>Waiting for the client&apos;s signature. Started {when(draft.startedAt)}{draft.startedBy ? ` by ${draft.startedBy}` : ""}. Check it, change anything, then you both sign and send it.</>
          : <>Client not here? Save a draft and get it signed later.</>}
      </p>

      {withClient && <p className="rounded-xl bg-sky-900/30 px-4 py-3 text-sm text-sky-200" data-testid="vsign-locked">{DRAFT_WITH_CLIENT}.</p>}
      <section className={card}>
        <h2 className={h2}>1. The job</h2>
        {draft?.jobCancelled && <p className="mb-2 text-sm text-amber-300">{JOB_CANCELLED} You can still get this signed and send it.</p>}
        {draft?.jobLocked && <p className="mb-2 text-xs text-gray-500">This draft stays on this job. The docket keeps the day of the work.</p>}
        {office && jobs.length > 8 && <input className={`${input} mb-2`} placeholder="Find a job - project or day" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Find a job" />}
        {jobs.length > 1 && (
          <select className={input} aria-label="Which job?" value={jobId} onChange={(e) => { setJobId(e.target.value); setPhotos([]); setReplaces(""); }}>
            <option value="">Which job?</option>
            {shownJobs.map((j) => <option key={j.id} value={j.id}>{j.label}</option>)}
          </select>
        )}
        {job && (
          <dl className="mt-2 grid grid-cols-[6.5rem_1fr] gap-y-1 text-sm">
            <dt className="text-gray-500">Date</dt><dd className="text-gray-200">{day(job.day)}{job.night ? " (night)" : ""}</dd>
            <dt className="text-gray-500">Project</dt><dd className="text-gray-200">{job.projectName}{job.jobNo ? ` · ${job.jobNo}` : ""}</dd>
            <dt className="text-gray-500">Address</dt><dd className="text-gray-200">{job.address || "-"}</dd>
            <dt className="text-gray-500">Client</dt><dd className="text-gray-200">{job.client || "-"}</dd>
            <dt className="text-gray-500">Docket #</dt><dd className="text-gray-400">Given when you send it</dd>
          </dl>
        )}
      </section>

      <section className={card}>
        <h2 className={h2}>2. Please tick</h2>
        <div className="grid grid-cols-2 gap-2">
          {TICKS.map((t) => {
            const on = ticks.includes(t.key);
            return (
              <button key={t.key} type="button" aria-pressed={on} onClick={() => setTicks((xs) => (on ? xs.filter((x) => x !== t.key) : [...xs, t.key]))}
                className={`flex min-h-[3.25rem] items-center gap-2 rounded-xl border px-3 py-2 text-left text-sm font-semibold ${on ? "border-brand-500 bg-brand-600/25 text-white" : "border-edge bg-panel2 text-gray-300"}`}>
                <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border ${on ? "border-brand-400 bg-brand-500 text-white" : "border-gray-500"}`}>{on && <Check size={16} />}</span>
                {t.label}
              </button>
            );
          })}
        </div>
        {ticks.includes("OTHER") && <input className={`${input} mt-2`} maxLength={LIMITS.otherText} placeholder="What is it?" value={otherText} onChange={(e) => setOtherText(e.target.value)} />}
      </section>

      <section className={card}>
        <h2 className={h2}>3. Variation works</h2>
        <p className="mb-2 text-xs text-gray-500">What was done, how many men, start and finish. Total hours = the time × the men - change it if it&apos;s not right.</p>
        <div className="space-y-3">
          {tasks.map((t, i) => {
            const calc = calcOf(t);
            const span = spanHours(t.start, t.finish);
            return (
              <div key={t.key} className="rounded-xl border border-edge/70 bg-panel2/40 p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-sm font-semibold text-gray-200">Task {i + 1}</span>
                  {tasks.length > 1 && <button type="button" className="rounded-lg p-2 text-gray-400 active:bg-panel2" aria-label={`Remove task ${i + 1}`} onClick={() => setTasks((ts) => ts.filter((x) => x.key !== t.key))}><X size={18} /></button>}
                </div>
                <textarea className={`${input} min-h-[88px]`} maxLength={LIMITS.description} placeholder="Description of work - scope, what was asked for" value={t.description} onChange={(e) => setTask(t.key, { description: e.target.value })} />
                <div className="mt-2 grid grid-cols-3 gap-2">
                  <label className="block"><span className="mb-1 block text-xs text-gray-400">Men</span>
                    <input className={input} inputMode="numeric" pattern="[0-9]*" maxLength={2} value={t.men} onChange={(e) => setTask(t.key, { men: e.target.value.replace(/\D/g, "").slice(0, 2) })} /></label>
                  <label className="block"><span className="mb-1 block text-xs text-gray-400">Start</span>
                    <input type="time" className={input} value={t.start} onChange={(e) => setTask(t.key, { start: e.target.value })} /></label>
                  <label className="block"><span className="mb-1 block text-xs text-gray-400">Finish</span>
                    <input type="time" className={input} value={t.finish} onChange={(e) => setTask(t.key, { finish: e.target.value })} /></label>
                </div>
                <label className="mt-2 block"><span className="mb-1 flex items-center justify-between text-xs text-gray-400">
                  <span>Total hrs spent{span != null ? ` (${span} h${t.men && Number(t.men) > 1 ? ` × ${t.men} men` : ""})` : ""}</span>
                  {t.edited && calc != null && <button type="button" className="text-brand-300" onClick={() => setTask(t.key, { edited: false, hours: "" })}>Use {calc} h</button>}
                </span>
                  <input className={input} inputMode="decimal" placeholder={calc != null ? String(calc) : "Hours"} value={t.edited ? t.hours : calc != null ? String(calc) : ""}
                    onChange={(e) => setTask(t.key, { edited: true, hours: decimals(e.target.value, 6) })} />
                </label>
              </div>
            );
          })}
        </div>
        {tasks.length < view.limits.tasks && <button type="button" className={`${secondary} mt-3`} onClick={() => setTasks((ts) => [...ts, blankTask()])}><Plus size={18} /> Another task</button>}
      </section>

      {view.itemMode === "LOADS" ? (
      <section className={card}>
        <h2 className={h2}>4. Loads</h2>
        <p className="mb-2 text-xs text-gray-500">How many loads, and what the material is.</p>
        <datalist id="variation-materials">{MATERIAL_SUGGESTIONS.map((m) => <option key={m} value={m} />)}</datalist>
        <div className="space-y-3">
          {items.map((x, i) => (
            <div key={x.key} className="rounded-xl border border-edge/70 bg-panel2/40 p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-sm font-semibold text-gray-200">Load row {i + 1}</span>
                <button type="button" className="rounded-lg p-2 text-gray-400 active:bg-panel2" aria-label={`Remove load row ${i + 1}`} onClick={() => setItems((xs) => xs.filter((y) => y.key !== x.key))}><X size={18} /></button>
              </div>
              <label className="block"><span className="mb-1 block text-xs text-gray-400">How many loads</span>
                <input className={input} inputMode="numeric" placeholder="e.g. 1" value={x.quantity} onChange={(e) => setItem(x.key, { quantity: e.target.value.replace(/[^0-9]/g, "").slice(0, 3), unit: LOADS })} /></label>
              <label className="mt-2 block"><span className="mb-1 block text-xs text-gray-400">Material type</span>
                <input className={input} list="variation-materials" maxLength={LIMITS.type} placeholder="e.g. mixed waste" value={x.type} onChange={(e) => setItem(x.key, { type: e.target.value, unit: LOADS })} /></label>
              <input className={`${input} mt-2`} maxLength={LIMITS.comment} placeholder="Comments (optional)" value={x.comment} onChange={(e) => setItem(x.key, { comment: e.target.value })} />
            </div>
          ))}
        </div>
        {items.length < view.limits.items && <button type="button" className={`${secondary} mt-3`} onClick={() => setItems((xs) => [...xs, { ...blankItem(), unit: LOADS }])}><Plus size={18} /> Add a load row</button>}
      </section>
      ) : (
      // The old quantity + unit rows - switched off 28 Nov 2026 (VARIATION_ITEMS=detailed brings them back).
      <section className={card}>
        <h2 className={h2}>4. Equipment / tools / materials / waste</h2>
        <p className="mb-2 text-xs text-gray-500">Quantity (or total m³), what it is, and any comments.</p>
        <div className="space-y-3">
          {items.map((x, i) => (
            <div key={x.key} className="rounded-xl border border-edge/70 bg-panel2/40 p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-sm font-semibold text-gray-200">Row {i + 1}</span>
                <button type="button" className="rounded-lg p-2 text-gray-400 active:bg-panel2" aria-label={`Remove row ${i + 1}`} onClick={() => setItems((xs) => xs.filter((y) => y.key !== x.key))}><X size={18} /></button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="block"><span className="mb-1 block text-xs text-gray-400">Quantity</span>
                  <input className={input} inputMode="decimal" value={x.quantity} onChange={(e) => setItem(x.key, { quantity: decimals(e.target.value, 9) })} /></label>
                <label className="block"><span className="mb-1 block text-xs text-gray-400">Unit</span>
                  <select className={input} value={x.unit} onChange={(e) => setItem(x.key, { unit: e.target.value })}>{UNITS.map((u) => <option key={u.key} value={u.key}>{u.label}</option>)}</select></label>
              </div>
              <input className={`${input} mt-2`} maxLength={LIMITS.type} placeholder="Type - e.g. 5t excavator, mixed waste, plasterboard" value={x.type} onChange={(e) => setItem(x.key, { type: e.target.value })} />
              <input className={`${input} mt-2`} maxLength={LIMITS.comment} placeholder="Comments (optional)" value={x.comment} onChange={(e) => setItem(x.key, { comment: e.target.value })} />
            </div>
          ))}
        </div>
        {items.length < view.limits.items && <button type="button" className={`${secondary} mt-3`} onClick={() => setItems((xs) => [...xs, blankItem()])}><Plus size={18} /> Add a row</button>}
      </section>
      )}

      <section className={card}>
        <h2 className={h2}>5. Photos and a note (optional)</h2>
        {view.media.on && job ? (
          <>
            {photos.length > 0 && (
              <div className="mb-2 flex flex-wrap gap-2">
                {photos.map((p) => {
                  const id = mediaIdOf(p);
                  return (
                    <span key={p} className="relative">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {id && <img src={`${api}/variation/media/${id}${draft ? `?draft=${draft.id}` : ""}`} alt="" className="h-16 w-16 rounded-lg object-cover" />}
                      <button type="button" className="absolute -right-1 -top-1 rounded-full bg-black/70 p-1 text-white" aria-label="Remove photo" onClick={() => setPhotos((ps) => ps.filter((x) => x !== p))}><X size={12} /></button>
                    </span>
                  );
                })}
              </div>
            )}
            {/* Adding a photo after the client signed: the question comes before the camera opens. Say "Change it", then tap again. */}
            <div onClickCapture={(e) => { if (!clientSigned.current) return; e.preventDefault(); e.stopPropagation(); ifAllowed(() => undefined); }}>
            <MediaUpload api={{ start: `${api}/variation/media/start`, parts: `${api}/variation/media/parts`, complete: `${api}/variation/media/complete` }}
              fields={{ area: "VARIATION", jobId: job.id, ...(draft ? { draftId: draft.id } : {}) }} kinds={["PHOTO"]} room={{ items: view.limits.photos - photos.length, videos: 0 }} busyChange={setUploading}
              onDone={(r) => { const ref = typeof r.body.ref === "string" ? r.body.ref : null; if (ref) setPhotos((ps) => [...ps, ref]); }} />
            </div>
          </>
        ) : (
          <p className="text-sm text-gray-500">{job ? "Photos can't be added right now - send it without, and send photos to the office if you need to." : "Pick the job first."}</p>
        )}
        <textarea className={`${input} mt-3 min-h-[80px]`} maxLength={LIMITS.note} placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
        {(sameJob.length > 0 || replaces) && (
          <label className="mt-3 block"><span className="mb-1 block text-sm text-gray-300">Fixing a docket you sent? (optional)</span>
            <select className={input} value={replaces} onChange={(e) => setReplaces(e.target.value)}>
              <option value="">No - this is a new one</option>
              {replaces && !sameJob.some((d) => d.number === replaces) && <option value={replaces}>Replaces {replaces}</option>}
              {sameJob.map((d) => <option key={d.id} value={d.number}>Replaces {d.number} ({day(d.day)})</option>)}
            </select>
          </label>
        )}
      </section>

      {!office && <>
      <section className={`${card} border-amber-500/40`}>
        <h2 className={h2}>6. Customer sign-off</h2>
        <p className="mb-3 text-sm text-gray-400">Hand the phone to the client. They check the whole docket from the top, type their name and sign.</p>
        <div className="mb-3 rounded-xl border border-edge bg-panel2/60 p-3 text-sm text-gray-300">
          <p>Client not here? Save a draft and get it signed later. Signatures aren&apos;t saved in a draft - you both sign when the docket is finished.</p>
          <button type="button" className={`${secondary} mt-2`} disabled={!job || uploading || busy} onClick={saveDraft}><Save size={18} /> Save draft</button>
        </div>
        <div className="space-y-2">
          <input className={input} maxLength={LIMITS.name} autoComplete="off" placeholder="Client's name" value={customerName} onChange={(e) => setCustomerName(e.target.value)} />
          <input className={input} maxLength={LIMITS.position} autoComplete="off" placeholder="Position (e.g. site manager)" value={customerPosition} onChange={(e) => setCustomerPosition(e.target.value)} />
          <SignaturePad key={`client-${pads}`} label="Client's signature" onChange={signClient} disabled={uploading} />
          {uploading && <p className="text-xs text-amber-300">Wait for the photos to finish sending, then sign.</p>}
          {/* VD-005 (Ilies approved 25 Nov 2026): the one line the client reads before signing. */}
          <p className="text-xs text-gray-400">Lobos keeps this docket, your name and signature as the record of this work.</p>
          <p className="text-xs text-gray-500">Date: today, when it&apos;s sent.</p>
        </div>
      </section>

      <section className={card}>
        <h2 className={h2}>7. Lobos sign-off</h2>
        <div className="space-y-2">
          <div className="rounded-xl border border-edge bg-panel2 px-3 py-3 text-base text-gray-200">{view.lobosName}</div>
          <input className={input} maxLength={LIMITS.position} placeholder="Position" value={lobosPosition} onChange={(e) => setLobosPosition(e.target.value)} />
          <SignaturePad key={`lobos-${pads}`} label="Your signature" onChange={setLobosSig} />
        </div>
      </section>
      </>}

      {(error ?? problem) && <div className="rounded-xl bg-red-900/30 px-4 py-3 text-sm text-red-300">
        {problem ?? error}
        {conflict && draft && (
          <button type="button" className={`${secondary} mt-2`} onClick={() => { if (window.confirm("Open the newer copy? What you changed here since you opened it will go - write down anything you need first.")) onReopen(draft.id); }}>Open it again</button>
        )}
      </div>}
      {waiting.length > 0 && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 sm:items-center" role="alertdialog" aria-modal="true" aria-label="The client has signed this">
          <div className="w-full max-w-md space-y-3 rounded-2xl border border-amber-500/50 bg-panel p-4">
            <p className="text-base text-gray-100">{ASK_CHANGE}</p>
            <button type="button" autoFocus className={primary} onClick={keepIt}>Keep it</button>
            <button type="button" className={secondary} onClick={changeIt}>Change it</button>
          </div>
        </div>
      )}
      <div className="sticky bottom-0 -mx-4 border-t border-edge bg-panel/95 px-4 pb-4 pt-3 backdrop-blur">
        {office ? (
          <button className={`${primary} whitespace-nowrap`} disabled={!job || uploading || busy || withClient} onClick={saveDraft} data-testid="office-save">
            {doing === "save" ? <Loader2 size={20} className="animate-spin" /> : <Save size={20} />} {doing === "save" ? "Saving…" : "Save draft"}
          </button>
        ) : (
        <div className="grid grid-cols-[2fr_3fr] gap-2">
          <button className={`${secondary} whitespace-nowrap !px-2`} disabled={!job || uploading || busy || withClient} onClick={saveDraft}>
            {doing === "save" ? <Loader2 size={20} className="animate-spin" /> : <Save size={20} />} {doing === "save" ? "Saving…" : "Save draft"}
          </button>
          <button className={`${primary} whitespace-nowrap !px-2`} disabled={!!missing || busy} onClick={send}>
            {doing === "send" ? <Loader2 size={20} className="animate-spin" /> : <Send size={20} />} {doing === "send" ? "Sending…" : "Send to the office"}
          </button>
        </div>
        )}
        {office ? <p className="mt-1.5 text-center text-xs text-gray-500">{withClient ? DRAFT_WITH_CLIENT : !job ? "Pick the job." : "It gets its docket number when the client signs it."}</p>
          : <p className={`mt-1.5 text-center text-xs ${missing ? "text-amber-300" : "text-gray-500"}`}>{missing ?? `It gets its docket number (like ${docketNo(12)}) when it's sent. It can't be changed after.`}</p>}
      </div>
    </div>
  );
}
