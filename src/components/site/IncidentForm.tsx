"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, ChevronLeft, Loader2, Send, X } from "lucide-react";
import { serverErrorMessage } from "@/lib/apiFetch";
import { mediaIdOf } from "@/lib/media/rules";
import MediaUpload from "./MediaUpload";
import SignaturePad from "./SignaturePad";
import { card, h2, input, primary } from "./CrewSignOn";
import { BODY_PARTS, INCIDENT_TYPES, LIMITS, MANAGEMENT_ANSWERS, MANAGEMENT_PROMPT, OTHERS_HIDDEN, TREATMENTS, othersHidden } from "@/lib/siteDocs/rules";
import { NONE_OF_THESE, S36_ITEMS, S37_ITEMS, SHOCK_SOURCES, classifyIncident, isShockSource, otherLines } from "@/lib/siteDocs/incidentLaw";
import type { LinkJobDTO, LinkViewDTO } from "@/lib/siteDocs/store";

// The incident report on the supervisor's phone (Ilies, 25 Nov 2026): drop-downs for the type, treatment and body part,
// when (default now), where, who (today's crew on the job, plus others typed), what happened, what was done straight
// away, witnesses, optional photos. Since 9 Dec 2026 it asks the legal questions (WHS Act ss35-37, lib/siteDocs/
// incidentLaw.ts): "Did it involve any of these?" (death + s36) and "Did any of these happen?" (s37), and only a report
// the law classes as NOTIFIABLE shows the red box - "Call management now - management notifies SafeWork" (Ilies, 9 Dec
// 2026: "management"; no SafeWork phone number on the link) - and asks "Management told?" Yes / Not yet. A report that
// isn't notifiable shows no box, question or SafeWork wording at all. Nobody is contacted automatically.
// The supervisor signs, then Send. After that this phone only ever shows "Sent - INC-0004", the date and the type.
// IL-004 (Ilies approved 9 Dec 2026): what's typed is kept in this tab's sessionStorage (never the signature) so a reload
// - e.g. after "This form was updated - reload the page" - doesn't lose it; it's cleared once the report is sent.

const nowLocal = () => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
};
const select = input;
const draftKeyOf = (jobId: string) => `lobos.incidentDraft.${jobId}`;
const str = (x: unknown) => (typeof x === "string" ? x : "");
const strs = (x: unknown) => (Array.isArray(x) ? x.filter((v): v is string => typeof v === "string").slice(0, 60) : []);

export default function IncidentForm({ api, view, job, onCancel, onSent }: { api: string; view: LinkViewDTO; job: LinkJobDTO; onCancel: () => void; onSent: (n: { number: string }) => void }) {
  const [type, setType] = useState("");
  const [treatment, setTreatment] = useState("");
  const [bodyPart, setBodyPart] = useState("");
  const [when, setWhen] = useState(nowLocal());
  const [location, setLocation] = useState("");
  const [people, setPeople] = useState<string[]>([]);
  const [others, setOthers] = useState("");
  const [what, setWhat] = useState("");
  const [action, setAction] = useState("");
  const [witnesses, setWitnesses] = useState("");
  const [s36, setS36] = useState<string[]>([]); // [] = not answered yet; ["NONE"] = none of these
  const [s37, setS37] = useState<string[]>([]);
  const [injured, setInjured] = useState<string[]>([]); // IL-005: "P:<crew id>" / "O:<line>" ticked "Injured?"
  const [shock, setShock] = useState(""); // the electric shock's power source (SHOCK_SOURCES), asked when it's ticked
  const [safework, setSafework] = useState("");
  const [photos, setPhotos] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [sig, setSig] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // IL-004: the draft - read once when the form opens, then kept up to date; cleared after a successful Send.
  const draftKey = draftKeyOf(job.id);
  const [restored, setRestored] = useState(false);
  const sent = useRef(false);
  useEffect(() => {
    try {
      const d = JSON.parse(window.sessionStorage.getItem(draftKey) ?? "null") as Record<string, unknown> | null;
      if (d && typeof d === "object" && d.v === 1) {
        const crewIds = new Set(job.crew.map((c) => c.id));
        setType(str(d.type)); setTreatment(str(d.treatment)); setBodyPart(str(d.bodyPart)); if (str(d.when)) setWhen(str(d.when));
        setLocation(str(d.location)); setPeople(strs(d.people).filter((x) => crewIds.has(x))); setOthers(str(d.others)); setWhat(str(d.what));
        setAction(str(d.action)); setWitnesses(str(d.witnesses)); setS36(strs(d.s36)); setS37(strs(d.s37)); setSafework(MANAGEMENT_ANSWERS.some((a) => a.key === d.safework) ? str(d.safework) : ""); setPhotos(strs(d.photos)); setInjured(strs(d.injured)); setShock(isShockSource(d.shock) ? d.shock : "");
      }
    } catch { /* no draft, or this browser keeps none */ }
    setRestored(true);
  }, [draftKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const draftJson = JSON.stringify({ v: 1, type, treatment, bodyPart, when, location, people, others, what, action, witnesses, s36, s37, safework, photos, injured, shock });
  useEffect(() => {
    if (!restored || sent.current) return;
    try { window.sessionStorage.setItem(draftKey, draftJson); } catch { /* full or off - typing still works */ }
  }, [restored, draftKey, draftJson]);
  const real = (xs: string[]) => xs.filter((x) => x !== NONE_OF_THESE);
  // IL-005: only ticks that still match someone on the report are sent (a person unpicked / a line removed drops off).
  const othersList = otherLines(others);
  const injuredNow = injured.filter((k) => (k.startsWith("P:") ? people.includes(k.slice(2)) : /^O:\d+$/.test(k) && Number(k.slice(2)) < othersList.length));
  const tickInjured = (k: string) => setInjured((xs) => (xs.includes(k) ? xs.filter((x) => x !== k) : [...xs, k]));
  const shockTicked = s37.includes("ELECTRIC_SHOCK");
  const notifiable = classifyIncident({ treatment, s36: real(s36), s37: real(s37), shockSource: shockTicked ? shock || "UNKNOWN" : null }).cls === "NOTIFIABLE";
  // Tick one: "None of these" stands alone; any other tick clears it.
  const toggle = (set: (f: (xs: string[]) => string[]) => void, key: string) => set((xs) => key === NONE_OF_THESE ? (xs.includes(key) ? [] : [key])
    : xs.includes(key) ? xs.filter((x) => x !== key) : [...xs.filter((x) => x !== NONE_OF_THESE), key]);

  const missing = !type ? "Pick the type." : !treatment ? "Pick the treatment (None if there was none)." : !bodyPart ? "Pick the body part (Not applicable if none)."
    : s36.length === 0 ? "Did it involve any of these? Tick them, or None of these." : s37.length === 0 ? "Did any of these happen? Tick them, or None of these."
    : type === "DANGEROUS" && real(s37).length === 0 ? "Which dangerous incident was it? Tick it in the list."
    : shockTicked && !shock ? "What was the power source? Pick one (Don't know is fine)."
    : othersHidden(others) ? OTHERS_HIDDEN
    : !when ? "When did it happen?" : location.trim().length < 2 ? "Where on site?" : what.trim().length < 10 ? "What happened? A few words at least."
    : action.trim().length < 2 ? "What was done straight away?" : notifiable && !safework ? "Management told? Yes or Not yet." : uploading ? "Wait for the photos to finish sending."
    : !sig ? "Sign it as the supervisor." : null;

  async function send() {
    if (missing) return;
    setBusy(true); setError(null);
    const body = {
      jobId: job.id, type, treatment, bodyPart, occurredAt: when, location, people, others, whatHappened: what, immediateAction: action, witnesses,
      s36, s37, shockSource: shockTicked ? shock : null, injured: injuredNow, promptShown: notifiable, safeworkCalled: notifiable ? safework : null, photoIds: photos.map((p) => mediaIdOf(p)).filter(Boolean), signature: sig,
    };
    const r = await fetch(`${api}/documents/incident`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    setBusy(false);
    if (!r) return setError("Couldn't send - no signal? Nothing was lost - try again.");
    if (!r.ok) return setError(await serverErrorMessage(r, "Couldn't send - try again."));
    sent.current = true;
    try { window.sessionStorage.removeItem(draftKey); } catch { /* none kept */ }
    onSent((await r.json()).incident);
  }

  return (
    <div className="space-y-4 pb-24">
      <button onClick={onCancel} className="flex items-center gap-1 py-2 text-sm text-gray-400"><ChevronLeft size={16} /> Back - nothing is sent</button>
      <h1 className="text-xl font-semibold text-gray-100">Incident report</h1>
      <p className="text-sm text-gray-400">{job.label}. Only the owner, the directors and the coordinator see it once it&apos;s sent - this phone keeps just the number.</p>

      <section className={card}>
        <h2 className={h2}>1. What kind</h2>
        <div className="space-y-2">
          <select className={select} value={type} onChange={(e) => setType(e.target.value)} aria-label="Type"><option value="">Type…</option>{INCIDENT_TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</select>
          <select className={select} value={treatment} onChange={(e) => setTreatment(e.target.value)} aria-label="Treatment"><option value="">Treatment…</option>{TREATMENTS.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</select>
          <select className={select} value={bodyPart} onChange={(e) => setBodyPart(e.target.value)} aria-label="Body part"><option value="">Body part…</option>{BODY_PARTS.map((b) => <option key={b} value={b}>{b}</option>)}</select>
        </div>
      </section>

      <section className={card}>
        <h2 className={h2}>2. Did it involve any of these?</h2>
        <p className="mb-2 text-xs text-gray-400">Tick every one that fits - or None of these.</p>
        <TickList items={[...S36_ITEMS.map((i) => ({ key: i.key, label: i.label })), { key: NONE_OF_THESE, label: "None of these" }]} on={s36} toggle={(k) => toggle(setS36, k)} />
      </section>

      <section className={card}>
        <h2 className={h2}>3. Did any of these happen?</h2>
        <p className="mb-2 text-xs text-gray-400">Even if nobody was hurt. Tick every one that fits - or None of these.</p>
        <TickList items={[...S37_ITEMS.map((i) => ({ key: i.key, label: i.label })), { key: NONE_OF_THESE, label: "None of these" }]} on={s37} toggle={(k) => toggle(setS37, k)} />
        {shockTicked && (
          <div className="mt-3">
            <p className="mb-2 text-sm font-semibold text-gray-200">What was the power source?</p>
            <div className="space-y-2" role="radiogroup" aria-label="What was the power source?">
              {SHOCK_SOURCES.map((s) => (
                <button key={s.key} type="button" role="radio" aria-checked={shock === s.key} onClick={() => setShock(s.key)}
                  className={`flex min-h-[3.25rem] w-full items-center gap-3 rounded-xl border px-3 py-2 text-left text-sm font-semibold ${shock === s.key ? "border-brand-500 bg-brand-600/25 text-white" : "border-edge bg-panel2 text-gray-300"}`}>
                  <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border ${shock === s.key ? "border-brand-400 bg-brand-500 text-white" : "border-gray-500"}`}>{shock === s.key && <Check size={16} />}</span>
                  {s.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      <section className={card}>
        <h2 className={h2}>4. When and where</h2>
        <input type="datetime-local" className={input} value={when} max={nowLocal()} onChange={(e) => setWhen(e.target.value)} aria-label="When" />
        <input className={`${input} mt-2`} maxLength={LIMITS.location} placeholder="Where on site - e.g. Level 3 east stairwell" value={location} onChange={(e) => setLocation(e.target.value)} />
      </section>

      <section className={card}>
        <h2 className={h2}>5. People involved</h2>
        {job.crew.length === 0 ? <p className="text-sm text-gray-400">Nobody is signed in on this job - type them below.</p> : (
          <div className="space-y-2">
            {job.crew.map((c) => {
              const on = people.includes(c.id);
              return (
                <div key={c.id} className="space-y-1">
                <button type="button" aria-pressed={on} onClick={() => setPeople((xs) => (on ? xs.filter((x) => x !== c.id) : xs.length < view.limits.people ? [...xs, c.id] : xs))}
                  className={`flex min-h-[3.25rem] w-full items-center gap-3 rounded-xl border px-3 py-2 text-left text-sm font-semibold ${on ? "border-brand-500 bg-brand-600/25 text-white" : "border-edge bg-panel2 text-gray-300"}`}>
                  <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border ${on ? "border-brand-400 bg-brand-500 text-white" : "border-gray-500"}`}>{on && <Check size={16} />}</span>
                  {c.name}{c.company ? <span className="font-normal text-gray-400"> · {c.company}</span> : null}
                </button>
                {on && <InjuredTick on={injured.includes(`P:${c.id}`)} toggle={() => tickInjured(`P:${c.id}`)} />}
                </div>
              );
            })}
          </div>
        )}
        <textarea className={`${input} mt-2 min-h-[70px]`} maxLength={LIMITS.others} placeholder="Others (name and company) - one per line" value={others} onChange={(e) => setOthers(e.target.value)} />
        {othersList.length > 0 && (
          <div className="mt-2 space-y-1">
            {othersList.map((o, i) => (
              <div key={`${i}-${o}`} className="flex items-center justify-between gap-2 rounded-xl border border-edge bg-panel2 px-3 py-1.5 text-sm text-gray-300">
                <span className="min-w-0 truncate">{o}</span>
                <InjuredTick on={injured.includes(`O:${i}`)} toggle={() => tickInjured(`O:${i}`)} />
              </div>
            ))}
          </div>
        )}
      </section>

      <section className={card}>
        <h2 className={h2}>6. What happened</h2>
        <textarea className={`${input} min-h-[120px]`} maxLength={LIMITS.whatHappened} placeholder="What happened" value={what} onChange={(e) => setWhat(e.target.value)} />
        <textarea className={`${input} mt-2 min-h-[90px]`} maxLength={LIMITS.immediateAction} placeholder="What was done straight away" value={action} onChange={(e) => setAction(e.target.value)} />
        <textarea className={`${input} mt-2 min-h-[70px]`} maxLength={LIMITS.witnesses} placeholder="Witnesses (optional)" value={witnesses} onChange={(e) => setWitnesses(e.target.value)} />
      </section>

      <section className={card}>
        <h2 className={h2}>7. Photos (optional)</h2>
        {view.media.on ? (
          <>
            {photos.length > 0 && (
              <div className="mb-2 flex flex-wrap gap-2">
                {photos.map((p) => {
                  const id = mediaIdOf(p);
                  return (
                    <span key={p} className="relative">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {id && <img src={`${api}/documents/media/${id}`} alt="" className="h-16 w-16 rounded-lg object-cover" />}
                      <button type="button" className="absolute -right-1 -top-1 rounded-full bg-black/70 p-1 text-white" aria-label="Remove photo" onClick={() => setPhotos((ps) => ps.filter((x) => x !== p))}><X size={12} /></button>
                    </span>
                  );
                })}
              </div>
            )}
            <MediaUpload api={{ start: `${api}/documents/media/start`, parts: `${api}/documents/media/parts`, complete: `${api}/documents/media/complete` }}
              fields={{ area: "INCIDENT", jobId: job.id }} kinds={["PHOTO"]} room={{ items: view.limits.photos - photos.length, videos: 0 }} busyChange={setUploading}
              onDone={(r) => { const ref = typeof r.body.ref === "string" ? r.body.ref : null; if (ref) setPhotos((ps) => [...ps, ref]); }} />
          </>
        ) : <p className="text-sm text-gray-500">Photos can&apos;t be added right now - send it without, and tell the office you have photos.</p>}
      </section>

      {notifiable && (
        <section className="rounded-2xl border-2 border-red-500 bg-red-900/40 p-4" role="alert">
          <h2 className="mb-2 flex items-center gap-2 text-lg font-bold text-red-100"><AlertTriangle size={22} /> Call management now</h2>
          <p className="text-base font-semibold text-red-50">{MANAGEMENT_PROMPT}</p>
          <p className="mt-3 text-sm text-red-100">Management told?</p>
          <div className="mt-2 space-y-2">
            {MANAGEMENT_ANSWERS.map((a) => (
              <button key={a.key} type="button" aria-pressed={safework === a.key} onClick={() => setSafework(a.key)}
                className={`flex min-h-[3.25rem] w-full items-center gap-3 rounded-xl border px-3 text-left text-sm font-semibold ${safework === a.key ? "border-white bg-white/15 text-white" : "border-red-400/60 text-red-100"}`}>
                <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border ${safework === a.key ? "border-white bg-white text-red-700" : "border-red-300"}`}>{safework === a.key && <Check size={16} />}</span>
                {a.label}
              </button>
            ))}
          </div>
        </section>
      )}

      <section className={card}>
        <h2 className={h2}>8. Supervisor sign-off</h2>
        <div className="mb-2 rounded-xl border border-edge bg-panel2 px-3 py-3 text-base text-gray-200">{view.supervisor}</div>
        <SignaturePad label="Your signature" onChange={setSig} />
      </section>

      {error && <div className="rounded-xl bg-red-900/30 px-4 py-3 text-sm text-red-300">{error}</div>}
      <div className="sticky bottom-0 -mx-4 border-t border-edge bg-panel/95 px-4 pb-4 pt-3 backdrop-blur">
        <button className={primary} disabled={!!missing || busy} onClick={send}>{busy ? <Loader2 size={20} className="animate-spin" /> : <Send size={20} />} {busy ? "Sending…" : "Send the report"}</button>
        <p className={`mt-1.5 text-center text-xs ${missing ? "text-amber-300" : "text-gray-500"}`}>{missing ?? "It gets its number (INC-0001 ...) when it's sent. It can't be changed after."}</p>
      </div>
    </div>
  );
}

// IL-005: "Injured?" beside each person on the report.
function InjuredTick({ on, toggle }: { on: boolean; toggle: () => void }) {
  return (
    <button type="button" aria-pressed={on} onClick={toggle}
      className={`ml-auto flex min-h-[2.5rem] items-center gap-2 rounded-lg border px-3 text-sm font-semibold ${on ? "border-red-400 bg-red-900/40 text-red-100" : "border-edge text-gray-400"}`}>
      <span className={`flex h-5 w-5 items-center justify-center rounded border ${on ? "border-red-300 bg-red-500 text-white" : "border-gray-500"}`}>{on && <Check size={14} />}</span>
      Injured?
    </button>
  );
}

function TickList({ items, on, toggle }: { items: { key: string; label: string }[]; on: string[]; toggle: (key: string) => void }) {
  return (
    <div className="space-y-2">
      {items.map((i) => {
        const ticked = on.includes(i.key);
        return (
          <button key={i.key} type="button" aria-pressed={ticked} onClick={() => toggle(i.key)}
            className={`flex min-h-[3.25rem] w-full items-center gap-3 rounded-xl border px-3 py-2 text-left text-sm font-semibold ${ticked ? "border-brand-500 bg-brand-600/25 text-white" : "border-edge bg-panel2 text-gray-300"}`}>
            <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border ${ticked ? "border-brand-400 bg-brand-500 text-white" : "border-gray-500"}`}>{ticked && <Check size={16} />}</span>
            {i.label}
          </button>
        );
      })}
    </div>
  );
}
