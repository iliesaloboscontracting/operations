"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { apiFetch, serverErrorMessage } from "@/lib/apiFetch";
import { hasMoney } from "@/lib/yard/collect";
import type { YardJobView } from "@/lib/siteRequests";

// YC-001 (Ilies approved 30 Nov 2026): "Close from the office" - for a yard job stuck on the way to site (the collector
// never tapped Delivered). The owner only (the server refuses everyone else - POST /api/yard/:id/office-close); a
// reason is required (no "$"). It closes as "Delivered (closed by office)" and the supervisor who asked is told.
export default function OfficeClose({ requestId, onSaved }: { requestId: string; onSaved: (job: YardJobView) => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const bad = reason.trim().length < 2 || hasMoney(reason);

  async function save() {
    setBusy(true);
    setErr(null);
    try {
      const res = await apiFetch(`/api/yard/${requestId}/office-close`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason }) });
      if (!res.ok) throw new Error(await serverErrorMessage(res, "Couldn't close it - try again."));
      onSaved(((await res.json()) as { job: YardJobView }).job);
      setOpen(false);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className="rounded-lg border border-amber-500/50 px-3 py-2 text-sm font-semibold text-amber-200 hover:bg-amber-500/10">
        Close from the office
      </button>
    );
  return (
    <div className="space-y-2 rounded-lg border border-edge bg-panel2 p-3">
      <label className="block text-sm">
        <span className="mb-1 block text-gray-300">Why is it being closed from the office? (the record shows it wasn&apos;t marked delivered on site)</span>
        <textarea className="w-full rounded-lg border border-edge bg-panel px-3 py-2 text-base text-gray-200" rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Sam confirmed by phone it's on site - his phone is flat" />
      </label>
      {hasMoney(reason) && <p className="text-xs text-red-400">No prices or amounts in the reason.</p>}
      {err && <p className="text-sm text-red-400">{err}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy || bad} onClick={save} className="flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">
          {busy && <Loader2 size={14} className="animate-spin" />} Close as delivered
        </button>
        <button type="button" onClick={() => { setOpen(false); setErr(null); }} className="px-2 py-2 text-sm text-gray-400">Cancel</button>
      </div>
    </div>
  );
}
