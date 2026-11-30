"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { apiFetch, serverErrorMessage } from "@/lib/apiFetch";
import type { CollectorChoice } from "@/lib/yard/collect";
import type { YardJobView } from "@/lib/siteRequests";

// Yard collections (Ilies, 30 Nov 2026: "approve the collection plan"): the owner picks who brings a READY yard job
// to site - anyone holding a live supervisor's or driver's link, by name and link kind. Shown only to the owner (the
// server refuses everyone else - PUT / DELETE /api/yard/:id/collector); he can change or remove it until it's
// collected. Everyone else just sees "Allocated to <name>".
export default function CollectorAllocate({ requestId, allocatedTo, onSaved }: {
  requestId: string;
  allocatedTo: string | null; // the name, when someone is allocated
  onSaved: (job: YardJobView) => void;
}) {
  const [open, setOpen] = useState(false);
  const [choices, setChoices] = useState<CollectorChoice[] | null>(null);
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open || choices) return;
    apiFetch("/api/yard/collectors")
      .then(async (r) => (r.ok ? ((await r.json()) as { collectors: CollectorChoice[] }).collectors : Promise.reject(new Error(await serverErrorMessage(r, "Couldn't load who can collect.")))))
      .then(setChoices)
      .catch((e: Error) => { setErr(e.message); setChoices([]); });
  }, [open, choices]);

  async function save(remove = false) {
    setBusy(true);
    setErr(null);
    try {
      const [collectorId, kind] = pick.split(":");
      const res = await apiFetch(`/api/yard/${requestId}/collector`, remove
        ? { method: "DELETE" }
        : { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ collectorId, kind }) });
      if (!res.ok) throw new Error(await serverErrorMessage(res, "Couldn't save - try again."));
      onSaved(((await res.json()) as { job: YardJobView }).job);
      setOpen(false);
      if (remove) setPick("");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className="rounded-lg border border-sky-500/50 px-3 py-2 text-sm font-semibold text-sky-200 hover:bg-sky-500/10">
        {allocatedTo ? "Change who's collecting" : "Allocate collection"}
      </button>
    );
  return (
    <div className="space-y-2 rounded-lg border border-edge bg-panel2 p-3">
      <label className="block text-sm">
        <span className="mb-1 block text-gray-300">Who brings it to site? (anyone with a supervisor&apos;s or driver&apos;s link)</span>
        {!choices ? (
          <span className="flex items-center gap-2 text-gray-500"><Loader2 size={14} className="animate-spin" /> Loading…</span>
        ) : (
          <select className="w-full rounded-lg border border-edge bg-panel px-3 py-2.5 text-base text-gray-200" value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">Pick a person</option>
            {choices.map((c) => <option key={`${c.id}:${c.kind}`} value={`${c.id}:${c.kind}`}>{c.label}</option>)}
          </select>
        )}
      </label>
      {err && <p className="text-sm text-red-400">{err}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy || !pick} onClick={() => save()} className="flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">
          {busy && <Loader2 size={14} className="animate-spin" />} {allocatedTo ? "Save" : "Allocate"}
        </button>
        {allocatedTo && (
          <button type="button" disabled={busy} onClick={() => save(true)} className="rounded-lg border border-red-500/40 px-3 py-2 text-sm text-red-300">Remove - supervisor collects</button>
        )}
        <button type="button" onClick={() => { setOpen(false); setErr(null); }} className="px-2 py-2 text-sm text-gray-400">Cancel</button>
      </div>
    </div>
  );
}
