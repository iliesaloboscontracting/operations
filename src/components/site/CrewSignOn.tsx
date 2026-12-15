"use client";

import { useState } from "react";
import { Check, ChevronLeft, PenLine, UserPlus } from "lucide-react";
import SignaturePad from "./SignaturePad";
import { serverErrorMessage } from "@/lib/apiFetch";
import type { LinkCrewDTO } from "@/lib/siteDocs/store";

// Crew sign-on on the supervisor's phone (site documents, Ilies 25 Nov 2026): a worker taps their name from TODAY's
// sign-ins on the job (nobody else can be picked - sign them in first), reads it, ticks "I understand" and signs with a
// finger. Used by the SWMS, the pre-start, the toolbox talk and a late sign-on. Big tap targets, one column.

export const card = "rounded-2xl border border-edge bg-panel p-4";
export const input = "w-full rounded-xl border border-edge bg-panel2 px-3 py-3 text-base text-gray-200 placeholder:text-gray-500 focus:outline-none focus:ring-2 focus:ring-brand-500/40 focus:border-brand-500";
export const primary = "flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-4 text-base font-semibold text-white disabled:opacity-40";
export const secondary = "flex w-full items-center justify-center gap-2 rounded-xl border border-edge bg-panel px-4 py-3.5 text-base font-semibold text-gray-200 active:bg-panel2";
export const h2 = "mb-2 text-base font-semibold text-gray-100";

// The list of today's crew: tap a name to sign. `done` = already signed (greyed, ticked).
export function CrewPicker({ crew, done, onPick, empty }: { crew: LinkCrewDTO[]; done: Set<string>; onPick: (c: LinkCrewDTO) => void; empty?: string }) {
  if (!crew.length) return <p className="text-sm text-gray-400">{empty ?? "Nobody is signed in on this job yet. Sign the crew in first (Sign in crew), then they can sign on."}</p>;
  return (
    <div className="space-y-2">
      {crew.map((c) => {
        const signed = done.has(c.id);
        return (
          <button key={c.id} type="button" disabled={signed} onClick={() => onPick(c)}
            className={`flex min-h-[3.5rem] w-full items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left ${signed ? "border-emerald-500/40 bg-emerald-500/10" : "border-edge bg-panel2 active:bg-panel"}`}>
            <span className="min-w-0">
              <span className="block truncate text-base font-semibold text-gray-100">{c.name}</span>
              <span className="block text-xs text-gray-400">{c.company ?? (c.staff ? "Lobos" : "")}{c.in ? ` · in ${c.in}` : ""}{c.out ? ` · out ${c.out}` : ""}</span>
            </span>
            {signed ? <span className="flex shrink-0 items-center gap-1 text-sm text-emerald-300"><Check size={18} /> Signed</span> : <span className="flex shrink-0 items-center gap-1 text-sm text-brand-300"><PenLine size={18} /> Sign</span>}
          </button>
        );
      })}
    </div>
  );
}

// Lobos crew on this project in the last 30 days who aren't on today's sign-ins (Ilies, 15 Dec 2026: "freedom to sign
// today for that date without have to reallocate"). Pre-starts and toolbox talks only (and their late sign-ons) - their
// line is marked "Not signed in on the day"; nothing is signed in. Folded away until the supervisor opens it.
export function ProjectCrewPicker({ people, done, onPick }: { people: { id: string; name: string }[]; done: Set<string>; onPick: (p: { id: string; name: string }) => void }) {
  const [open, setOpen] = useState(false);
  if (!people.length) return null;
  return (
    <div className="mt-3">
      <button type="button" onClick={() => setOpen((x) => !x)} aria-expanded={open} className={`${secondary} text-sm`}>
        <UserPlus size={18} /> {open ? "Hide" : "Someone from this project not signed in today"} ({people.length})
      </button>
      {open && (
        <div className="mt-2 space-y-2">
          <p className="text-xs text-amber-300">Lobos crew on this project in the last 30 days. Their line is marked &quot;not signed in on the day&quot; - it doesn&apos;t sign them in.</p>
          {people.map((p) => {
            const signed = done.has(p.id);
            return (
              <button key={p.id} type="button" disabled={signed} onClick={() => onPick(p)}
                className={`flex min-h-[3.25rem] w-full items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left ${signed ? "border-emerald-500/40 bg-emerald-500/10" : "border-amber-500/40 bg-panel2 active:bg-panel"}`}>
                <span className="min-w-0"><span className="block truncate text-base font-semibold text-gray-100">{p.name}</span><span className="block text-xs text-amber-300">Not signed in today</span></span>
                {signed ? <span className="flex shrink-0 items-center gap-1 text-sm text-emerald-300"><Check size={18} /> Signed</span> : <span className="flex shrink-0 items-center gap-1 text-sm text-brand-300"><PenLine size={18} /> Sign</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// A subcontractor added by name (Ilies, 3 Dec 2026: "Add by name" - SWMS, Pre-start, Toolbox talk): someone who is
// part of the works but never signs in on our QR. The supervisor types name + company (+ trade), then hands the phone
// over and they read, tick and sign like crew. No sign-in is made. Lobos staff are refused by the server (sign them in).
export type Subbie = { name: string; company: string; trade: string };
export const subbieText = (s: Subbie) => `${s.name.trim()} (${s.company.trim()}${s.trade.trim() ? `, ${s.trade.trim()}` : ""})`;
const norm = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
export const sameSubbie = (a: Subbie, b: Subbie) => norm(a.name) === norm(b.name) && norm(a.company) === norm(b.company);

// Ask the server about a name before the person reads and signs (same rules as Send: not Lobos staff, not a Lobos
// company, not you, not already signed, the day's 60). Send still checks again. null = fine.
export async function checkByName(api: string, s: Subbie, extra: Record<string, string> = {}): Promise<string | null> {
  const r = await fetch(`${api}/documents/subcontractor`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ subcontractor: s, ...extra }) }).catch(() => null);
  if (!r) return "No signal - try again.";
  return r.ok ? null : serverErrorMessage(r, "Couldn't check that name - try again.");
}

export function AddByNameButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} className={`${secondary} mt-2 disabled:opacity-40`}>
      <UserPlus size={18} /> Add someone not signed in (subcontractor)
    </button>
  );
}

export function AddByNameForm({ onNext, onCancel, error, check }: { onNext: (s: Subbie) => void; onCancel: () => void; error?: string | null; check?: (s: Subbie) => Promise<string | null> }) {
  const [s, setS] = useState<Subbie>({ name: "", company: "", trade: "" });
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const next = async () => {
    const sub = { name: s.name.trim(), company: s.company.trim(), trade: s.trade.trim() };
    if (check) {
      setBusy(true); setRefused(null);
      const no = await check(sub);
      setBusy(false);
      if (no) return setRefused(no);
    }
    onNext(sub);
  };
  const missing = s.name.trim().length < 2 ? "Type their full name." : s.company.trim().length < 2 ? "Type their company." : /[$＄﹩]/.test(`${s.name}${s.company}${s.trade}`) ? "Leave prices and amounts off." : null;
  return (
    <div className="space-y-4">
      <button onClick={onCancel} className="flex items-center gap-1 py-2 text-sm text-gray-400"><ChevronLeft size={16} /> Back - nobody added</button>
      <h1 className="text-xl font-semibold text-gray-100">Add someone not signed in</h1>
      <p className="text-sm text-gray-400">For a subcontractor or anyone else working on site who doesn&apos;t sign in on our QR. Lobos staff sign in first and pick their name from the crew list.</p>
      <div className={`${card} space-y-3`}>
        <label className="block"><span className="mb-1 block text-sm text-gray-300">Full name</span>
          <input className={input} maxLength={80} autoComplete="off" value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} /></label>
        <label className="block"><span className="mb-1 block text-sm text-gray-300">Company</span>
          <input className={input} maxLength={80} autoComplete="off" value={s.company} onChange={(e) => setS({ ...s, company: e.target.value })} /></label>
        <label className="block"><span className="mb-1 block text-sm text-gray-300">Trade (optional)</span>
          <input className={input} maxLength={40} autoComplete="off" placeholder="e.g. Electrician" value={s.trade} onChange={(e) => setS({ ...s, trade: e.target.value })} /></label>
      </div>
      {(refused ?? error) && <div className="rounded-xl bg-red-900/30 px-4 py-3 text-sm text-red-300">{refused ?? error}</div>}
      <button className={primary} disabled={!!missing || busy} onClick={next}>{busy ? "Checking..." : "Next - hand them the phone"}</button>
      {missing && <p className="text-center text-xs text-amber-300">{missing}</p>}
    </div>
  );
}

// One person signing: "Hand the phone to <name>", what they're signing for, "I understand", the pad, Save.
export function SignOnPanel({ who, tickText, children, busy, error, onSave, onCancel }: {
  who: string; tickText: string; children?: React.ReactNode; busy?: boolean; error?: string | null;
  onSave: (png: string) => void; onCancel: () => void;
}) {
  const [ok, setOk] = useState(false);
  const [png, setPng] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      <button onClick={onCancel} className="flex items-center gap-1 py-2 text-sm text-gray-400"><ChevronLeft size={16} /> Back - not signed</button>
      <div className={`${card} border-amber-500/40`}>
        <p className="text-sm text-gray-400">Hand the phone to</p>
        <p className="text-xl font-semibold text-gray-100">{who}</p>
      </div>
      {children}
      <label className={`${card} flex cursor-pointer items-start gap-3`}>
        <input type="checkbox" className="mt-1 h-6 w-6 shrink-0 accent-brand-500" checked={ok} onChange={(e) => setOk(e.target.checked)} />
        <span className="text-base text-gray-100">{tickText}</span>
      </label>
      <div className={card}>
        <SignaturePad label={`${who} - sign here`} onChange={setPng} disabled={!ok} />
        {!ok && <p className="mt-1 text-xs text-amber-300">Tick the box first.</p>}
      </div>
      {error && <div className="rounded-xl bg-red-900/30 px-4 py-3 text-sm text-red-300">{error}</div>}
      <button className={primary} disabled={!ok || !png || busy} onClick={() => png && onSave(png)}>{busy ? "Saving…" : "Save my signature"}</button>
    </div>
  );
}
