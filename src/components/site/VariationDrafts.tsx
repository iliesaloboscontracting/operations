"use client";

import { useState } from "react";
import { FileSignature, Loader2 } from "lucide-react";
import { serverErrorMessage } from "@/lib/apiFetch";
import type { DraftListDTO, DraftRowDTO } from "@/lib/variations/draftRules";

// The drafts on the variation docket screen (Ilies, 14 Dec 2026: "allow drafts varitation dockets to be filled out
// incase the buiklder is unavailable.. allow unlimited amount of drafts"): above the sent ones, newest first, tap to
// carry on. 20 at a time with "Show more" and how many there are - never cut short quietly. Discard asks first; the
// office's copy is kept. No prices.
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`).toLocaleDateString("en-AU", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric" });
const when = (iso: string) => new Date(iso).toLocaleString("en-AU", { timeZone: "Australia/Sydney", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export default function VariationDrafts({ api, first, opening, onOpen, onDiscarded }: {
  api: string; first: DraftListDTO; opening: string | null; onOpen: (id: string) => void; onDiscarded: () => void;
}) {
  const [more, setMore] = useState<DraftRowDTO[]>([]);
  const [next, setNext] = useState(first.next);
  const [asking, setAsking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rows = [...first.rows, ...more.filter((m) => !first.rows.some((r) => r.id === m.id))];

  async function showMore() {
    setBusy(true); setError(null);
    const r = await fetch(`${api}/variation/drafts?before=${next}`).catch(() => null);
    setBusy(false);
    if (!r || !r.ok) return setError(r ? await serverErrorMessage(r, "Couldn't load the rest - try again.") : "No signal - try again.");
    const j = (await r.json()) as DraftListDTO;
    setMore((xs) => [...xs, ...j.rows.filter((n) => !xs.some((x) => x.id === n.id))]);
    setNext(j.next);
  }
  async function discard(d: DraftRowDTO) {
    setBusy(true); setError(null);
    const r = await fetch(`${api}/variation/drafts/${d.id}/discard`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version: d.version }) }).catch(() => null);
    setBusy(false); setAsking(null);
    if (!r) return setError("No signal - the draft is still here. Try again.");
    if (!r.ok) return setError(await serverErrorMessage(r, "Couldn't discard it - try again."));
    onDiscarded();
  }

  if (!first.total) return null;
  return (
    <section>
      <h2 className="mb-2 text-base font-semibold text-gray-100">Drafts ({first.total})</h2>
      <p className="mb-2 text-sm text-gray-400">Waiting for the client&apos;s signature. Tap one to carry on, or to get it signed and send it.</p>
      {error && <div className="mb-3 rounded-xl bg-red-900/30 px-4 py-3 text-sm text-red-300">{error}</div>}
      <div className="space-y-3">
        {rows.map((d) => (
          <div key={d.id} className="rounded-2xl border border-amber-500/40 bg-panel p-4">
            <button className="flex w-full items-start gap-3 text-left disabled:opacity-60" disabled={!!opening || busy} onClick={() => onOpen(d.id)}>
              <span className="mt-0.5 shrink-0 text-amber-300">{opening === d.id ? <Loader2 size={20} className="animate-spin" /> : <FileSignature size={20} />}</span>
              <span className="min-w-0 flex-1">
                <span className="block break-words font-semibold text-gray-100">{d.project}</span>
                <span className="block text-sm text-gray-400">Work done {day(d.day)}{d.night ? " (night)" : ""}</span>
                <span className="mt-1 block break-words text-sm text-gray-300">{d.summary}</span>
                {d.startedBy && <span className="mt-1 block text-xs text-sky-300">Started by {d.startedBy}</span>}
                <span className="mt-1 block text-xs text-gray-500">Saved {when(d.savedAt)}</span>
              </span>
            </button>
            {asking === d.id ? (
              <div className="mt-3 border-t border-edge/60 pt-3">
                <p className="mb-2 text-sm text-gray-200">Discard this draft? It comes off your list and you can&apos;t bring it back.</p>
                <div className="grid grid-cols-2 gap-2">
                  <button className="rounded-xl border border-edge bg-panel px-3 py-3 text-sm font-semibold text-gray-200" disabled={busy} onClick={() => setAsking(null)}>Keep it</button>
                  <button className="rounded-xl bg-red-700 px-3 py-3 text-sm font-semibold text-white disabled:opacity-40" disabled={busy} onClick={() => discard(d)}>Yes, discard</button>
                </div>
              </div>
            ) : (
              <button className="-mb-2 mt-1 min-h-[2.75rem] w-full text-right text-sm text-gray-400" disabled={busy} onClick={() => setAsking(d.id)}>Discard draft</button>
            )}
          </div>
        ))}
      </div>
      {next && (
        <button className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-edge bg-panel px-4 py-3.5 text-base font-semibold text-gray-200 active:bg-panel2" disabled={busy} onClick={showMore}>
          {busy && <Loader2 size={18} className="animate-spin" />} Show more ({Math.max(1, first.total - rows.length)} more)
        </button>
      )}
    </section>
  );
}
