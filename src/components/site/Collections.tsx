"use client";

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { Camera, Loader2, X } from "lucide-react";
import { resizePhoto } from "@/lib/imageResize";
import { serverErrorMessage } from "@/lib/apiFetch";
import { useAutoRefresh } from "@/lib/useAutoRefresh";
import { PRIORITY_DOT, requestNo, typeOf, whenText } from "@/lib/requestTypes";
import { NOTE_MAX, hasMoney } from "@/lib/yard/collect";
import type { CollectionView } from "@/lib/siteRequests";

// "Collections for you" (yard collections, Ilies 30 Nov 2026) - on a supervisor's or driver's link: the yard jobs the
// owner allocated to this person. Each shows what to take, where it's going, the yard's photo and note. At the yard:
// Collected (a photo if you like). On site: Delivered - a photo of it on site (required) and an optional note
// ("left with Sam at the gate"). The supervisor who asked is told. Words and dates only - never a price.
//   api: the link's API base (/api/site/<link>)

const input =
  "w-full rounded-lg border border-edge bg-panel2 px-3 py-2.5 text-base text-gray-200 placeholder:text-gray-500 focus:outline-none focus:ring-2 focus:ring-brand-500/40 focus:border-brand-500";
const primary = "flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-3 text-base font-semibold text-white disabled:opacity-50";

export default function Collections({ api, onChange }: { api: string; onChange?: () => void }) {
  const [rows, setRows] = useState<CollectionView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    const res = await fetch(`${api}/collections`).catch(() => null);
    if (!res?.ok) return setError(res ? await serverErrorMessage(res, "Couldn't load your collections.") : "Couldn't load - check your signal.");
    setError(null);
    setRows(((await res.json()) as { collections: CollectionView[] }).collections);
  }, [api]);
  useEffect(() => { load(); }, [load]);
  useAutoRefresh(load, 30_000);

  if (!rows) return error ? <p className="text-sm text-red-400">{error}</p> : <div className="py-10 text-center"><Loader2 className="mx-auto animate-spin text-gray-500" /></div>;
  const open = rows.filter((r) => !r.delivered);
  const done = rows.filter((r) => r.delivered);
  const saved = (c: CollectionView) => { setRows((rs) => (rs ? rs.map((x) => (x.id === c.id ? c : x)) : rs)); onChange?.(); };
  return (
    <div>
      <h1 className="mb-1 text-xl font-semibold text-gray-100">Collections for you</h1>
      <p className="mb-4 text-sm text-gray-500">Gear the yard has ready for you to take to site. Tap Collected when you pick it up, then Delivered on site with a photo.</p>
      {error && <p className="mb-3 text-sm text-red-400">{error}</p>}
      {!open.length && <p className="mb-4 rounded-xl border border-edge bg-panel p-4 text-sm text-gray-400">Nothing to collect right now.</p>}
      <div className="space-y-3">
        {open.map((c) => <Collection key={c.id} api={api} c={c} onSaved={saved} />)}
      </div>
      {!!done.length && (
        <section className="mt-6">
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wider text-gray-400">Delivered - last 2 days</h2>
          <div className="space-y-3">{done.map((c) => <Collection key={c.id} api={api} c={c} onSaved={saved} />)}</div>
        </section>
      )}
    </div>
  );
}

function Collection({ api, c, onSaved }: { api: string; c: CollectionView; onSaved: (c: CollectionView) => void }) {
  const [mode, setMode] = useState<"COLLECTED" | "DELIVERED" | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [show, setShow] = useState<"ready" | "collected" | "delivered" | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const type = typeOf(c.kind);
  const onTheWay = c.status === "ON_THE_WAY";
  const noteBad = note.length > NOTE_MAX || hasMoney(note);

  async function act(action: "COLLECTED" | "DELIVERED") {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`${api}/collections/${c.id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...(photo ? { photo } : {}), ...(action === "DELIVERED" && note.trim() ? { note } : {}) }),
      });
      if (!res.ok) throw new Error(await serverErrorMessage(res, "Couldn't save - check your signal and try again."));
      onSaved(((await res.json()) as { collection: CollectionView }).collection);
      setMode(null);
      setPhoto(null);
      setNote("");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function addPhoto(f: File | undefined) {
    if (!f) return;
    setErr(null);
    try {
      setPhoto(await resizePhoto(f));
    } catch {
      setErr("Couldn't use that photo - try another.");
    } finally {
      if (file.current) file.current.value = "";
    }
  }

  return (
    <div className={`rounded-xl border border-edge bg-panel p-4 ${c.delivered ? "opacity-75" : ""}`}>
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-gray-500">{requestNo(c.number)} · {type?.label ?? c.label}</span>
        <span className={`rounded px-2 py-0.5 text-xs font-semibold ${c.delivered ? "bg-emerald-500/15 text-emerald-300" : onTheWay ? "bg-brand-600/25 text-brand-200" : "bg-sky-500/15 text-sky-300"}`}>
          {c.delivered ? "Delivered" : onTheWay ? "On the way" : "Ready at the yard"}
        </span>
      </div>
      <div className="text-base font-semibold text-gray-100">{PRIORITY_DOT[c.priority]} {c.summary}</div>
      <div className="text-sm text-gray-400">To {c.site} · needed by {whenText(c.neededBy)} · for {c.requestedBy}</div>
      <dl className="mt-2 grid grid-cols-[100px_1fr] gap-x-2 gap-y-0.5 text-sm">
        {type?.fields.map((f) => (c.details[f.key] ? (
          <Fragment key={f.key}><dt className="text-gray-500">{f.label}</dt><dd className="text-gray-200">{c.details[f.key]}</dd></Fragment>
        ) : null))}
      </dl>
      {c.note && <p className="mt-2 rounded-lg bg-panel2 px-3 py-2 text-sm text-gray-300">Supervisor: “{c.note}”</p>}
      {c.readyAt && <p className="mt-2 text-sm text-emerald-300">Ready at the yard {whenText(c.readyAt)}{c.readyBy ? ` · ${c.readyBy}` : ""}</p>}
      {c.readyNote && <p className="mt-1 text-sm text-amber-300">Yard note: {c.readyNote}</p>}
      {c.collectedAt && <p className="mt-1 text-sm text-gray-300">Collected {whenText(c.collectedAt)}</p>}
      {c.deliveredAt && <p className="mt-1 text-sm text-emerald-300">Delivered {whenText(c.deliveredAt)}{c.deliveredNote ? ` - “${c.deliveredNote}”` : ""}</p>}
      <div className="mt-2 flex flex-wrap gap-3 text-sm">
        {c.hasReadyPhoto && <button onClick={() => setShow((s) => (s === "ready" ? null : "ready"))} className="text-gray-300 underline">{show === "ready" ? "Hide photo" : "The yard's photo"}</button>}
        {c.hasCollectedPhoto && <button onClick={() => setShow((s) => (s === "collected" ? null : "collected"))} className="text-gray-300 underline">{show === "collected" ? "Hide photo" : "Your collected photo"}</button>}
        {c.hasDeliveredPhoto && <button onClick={() => setShow((s) => (s === "delivered" ? null : "delivered"))} className="text-gray-300 underline">{show === "delivered" ? "Hide photo" : "Your delivered photo"}</button>}
      </div>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {show && <img src={`${api}/collections/${c.id}/photo?which=${show}`} alt="" className="mt-2 max-h-72 w-full rounded-lg object-contain" />}

      {!c.delivered && (
        <div className="mt-3">
          {mode ? (
            <div className="space-y-2 rounded-lg border border-edge bg-panel2 p-3">
              <input ref={file} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => addPhoto(e.target.files?.[0])} />
              {photo ? (
                <div className="relative">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={photo} alt="" className="max-h-56 w-full rounded-lg object-cover" />
                  <button onClick={() => setPhoto(null)} className="absolute right-2 top-2 rounded-full bg-black/60 p-1.5 text-white" aria-label="Remove photo"><X size={16} /></button>
                </div>
              ) : (
                <button type="button" onClick={() => file.current?.click()} className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-edge px-4 py-6 text-sm text-gray-300">
                  <Camera size={18} /> {mode === "DELIVERED" ? "Photo of it on site (required)" : "Photo of what you picked up (optional)"}
                </button>
              )}
              {mode === "DELIVERED" && (
                <label className="block">
                  <span className="mb-1 block text-sm text-gray-300">Note (optional)</span>
                  <input className={input} maxLength={NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. left with Sam at the gate" />
                  {noteBad && <span className="mt-1 block text-xs text-red-400">No prices or amounts, and under {NOTE_MAX} characters.</span>}
                </label>
              )}
              {err && <p className="text-sm text-red-400">{err}</p>}
              <button className={primary} disabled={busy || (mode === "DELIVERED" && (!photo || noteBad))} onClick={() => act(mode)}>
                {busy && <Loader2 size={18} className="animate-spin" />} {mode === "DELIVERED" ? "Delivered" : "Collected"}
              </button>
              <button className="w-full py-1 text-sm text-gray-400" onClick={() => { setMode(null); setPhoto(null); setErr(null); }}>Back</button>
            </div>
          ) : onTheWay ? (
            <button onClick={() => setMode("DELIVERED")} className="w-full rounded-lg bg-emerald-600 px-3 py-3 text-base font-semibold text-white">Delivered</button>
          ) : (
            <button onClick={() => setMode("COLLECTED")} className="w-full rounded-lg bg-brand-600 px-3 py-3 text-base font-semibold text-white">Collected</button>
          )}
          {err && !mode && <p className="mt-2 text-sm text-red-400">{err}</p>}
        </div>
      )}
    </div>
  );
}
