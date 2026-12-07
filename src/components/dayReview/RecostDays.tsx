"use client";

import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { apiFetch } from "@/lib/apiFetch";

// Admin only (7 Dec 2026, Ilies): when a rate was filled in after its days were closed, work out every closed day in a
// range again from today's rates - one reason, kept in each day's history; open days are left alone.
export default function RecostDays({ defaultTo, onDone }: { defaultTo: string; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState(defaultTo);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function go() {
    if (!confirm(`Re-cost every closed day from ${from} to ${to} with today's rates? Each day's earlier costs are kept as history.`)) return;
    setBusy(true);
    setMsg(null);
    const res = await apiFetch("/api/day-close/recost", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ from, to, reason }) });
    const b = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setMsg({ ok: false, text: b.error ?? "Couldn't re-cost those days." });
    const n = b.recosted?.length ?? 0;
    setMsg({
      ok: true,
      text: `${n} closed day${n === 1 ? "" : "s"} re-costed${b.nowCosted ? ` - ${b.nowCosted} allocation${b.nowCosted === 1 ? "" : "s"} now have a cost, on ${b.changed.length} day${b.changed.length === 1 ? "" : "s"}` : " - nothing that was missing a cost changed"}.${b.skipped?.length ? ` Not done (changed while working, try again): ${b.skipped.join(", ")}.` : ""}`,
    });
    onDone();
  }

  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="inline-flex items-center gap-1.5 rounded-md border border-edge px-2.5 py-1 text-xs text-gray-300 hover:bg-panel2">
        <RefreshCw size={12} /> Re-cost closed days
      </button>
    );
  }
  const input = "rounded-md border border-edge bg-panel2 px-2 py-1 text-sm text-gray-200";
  return (
    <div className="rounded-xl border border-edge bg-panel p-3 shadow-soft">
      <div className="mb-1 text-sm font-semibold text-gray-100">Re-cost closed days</div>
      <p className="mb-2 text-[11px] text-gray-500">After a rate is filled in: works out every closed day in the range again from today&apos;s rates. Open days are left alone. The earlier costs and your reason are kept in each day&apos;s history.</p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-[11px] text-gray-400">From<br /><input type="date" className={input} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-[11px] text-gray-400">To<br /><input type="date" className={input} value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <label className="min-w-[14rem] flex-1 text-[11px] text-gray-400">Reason<br /><input className={`${input} w-full`} maxLength={300} placeholder="e.g. Night rates added 7 Dec" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        <button onClick={go} disabled={busy || !from || !to || reason.trim().length < 3} className="rounded-md bg-brand-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50">
          {busy ? "Working..." : "Re-cost"}
        </button>
        <button onClick={() => { setOpen(false); setMsg(null); }} className="px-2 py-1.5 text-xs text-gray-400 hover:text-gray-200">Close</button>
      </div>
      {msg && <div className={`mt-2 rounded-md px-2 py-1.5 text-xs ${msg.ok ? "bg-emerald-900/30 text-emerald-300" : "bg-red-900/30 text-red-300"}`}>{msg.text}</div>}
    </div>
  );
}
