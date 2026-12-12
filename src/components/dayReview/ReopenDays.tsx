"use client";

import { useEffect, useState } from "react";
import { Unlock, X } from "lucide-react";
import { apiFetch } from "@/lib/apiFetch";
import { REOPEN_MAX_DAYS, REOPEN_REASON_MAX, reopenDatesFromLink } from "@/lib/reopenInput";

const dayText = (d: string) => new Intl.DateTimeFormat("en-AU", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(d + "T00:00:00Z"));

// Admin only (12 Dec 2026, Ilies: "yes build it"): re-open several closed days in one press, one reason. A link can
// list the days (/day-review?reopen=2026-11-03,2026-11-04) - it only fills the box in.
export default function ReopenDays({ onDone }: { onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [dates, setDates] = useState<string[]>([]);
  const [pick, setPick] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    const listed = reopenDatesFromLink(new URLSearchParams(window.location.search).get("reopen"));
    if (listed.length) { setDates(listed); setOpen(true); }
  }, []);

  const add = () => {
    const next = reopenDatesFromLink([...dates, pick].join(","));
    setDates(next);
    setPick("");
    setMsg(null);
  };

  async function go() {
    const n = dates.length;
    if (!confirm(`Re-open ${n} day${n === 1 ? "" : "s"}?\n\n${dates.map(dayText).join("\n")}\n\nTheir costs go back to live until each day is closed again. The earlier costs are kept as history.`)) return;
    setBusy(true);
    setMsg(null);
    const res = await apiFetch("/api/day-close/reopen", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dates, reason }) }).catch(() => null);
    const b = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    if (!res || !res.ok) return setMsg({ ok: false, text: b.error ?? "Couldn't re-open those days - nothing was changed." });
    const done: string[] = b.reopened ?? [], left: string[] = b.notClosed ?? [];
    setMsg({ ok: true, text: `${done.length} day${done.length === 1 ? "" : "s"} re-opened${done.length ? `: ${done.map(dayText).join(", ")}` : ""}.${left.length ? ` Already open: ${left.map(dayText).join(", ")}.` : ""}` });
    setDates([]);
    onDone();
  }

  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="inline-flex items-center gap-1.5 rounded-md border border-edge px-2.5 py-1 text-xs text-gray-300 hover:bg-panel2">
        <Unlock size={12} /> Re-open several days
      </button>
    );
  }
  const input = "rounded-md border border-edge bg-panel2 px-2 py-1 text-sm text-gray-200";
  return (
    <div className="rounded-xl border border-edge bg-panel p-3 shadow-soft">
      <div className="mb-1 text-sm font-semibold text-gray-100">Re-open several days</div>
      <p className="mb-2 text-[11px] text-gray-500">So hours or allocations on closed days can be fixed. Close each day again afterwards. The earlier costs and your reason are kept in each day&apos;s history.</p>
      {dates.length > 0 && (
        <ul className="mb-2 flex flex-wrap gap-1.5">
          {dates.map((d) => (
            <li key={d} className="inline-flex items-center gap-1 rounded-full border border-edge bg-panel2 px-2.5 py-1 text-xs text-gray-200">
              {dayText(d)}
              <button type="button" aria-label={`Take ${dayText(d)} off the list`} disabled={busy} onClick={() => setDates(dates.filter((x) => x !== d))} className="text-gray-500 hover:text-gray-200"><X size={12} /></button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-[11px] text-gray-400">Add a day<br /><input type="date" className={input} value={pick} onChange={(e) => setPick(e.target.value)} /></label>
        <button type="button" onClick={add} disabled={busy || !pick || dates.length >= REOPEN_MAX_DAYS} className="rounded-md border border-edge px-2.5 py-1.5 text-xs text-gray-300 disabled:opacity-50">Add</button>
        <label className="min-w-[14rem] flex-1 text-[11px] text-gray-400">Reason<br /><input className={`${input} w-full`} maxLength={REOPEN_REASON_MAX} placeholder="e.g. Enter hours from sign-ins" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        <button type="button" onClick={go} disabled={busy || !dates.length || reason.trim().length < 3} className="rounded-md bg-brand-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50">
          {busy ? "Working..." : dates.length ? `Re-open ${dates.length} day${dates.length === 1 ? "" : "s"}` : "Re-open"}
        </button>
        <button type="button" onClick={() => { setOpen(false); setMsg(null); }} className="px-2 py-1.5 text-xs text-gray-400 hover:text-gray-200">Cancel</button>
      </div>
      {msg && <div role="status" className={`mt-2 rounded-md px-2 py-1.5 text-xs ${msg.ok ? "bg-emerald-900/30 text-emerald-300" : "bg-red-900/30 text-red-300"}`}>{msg.text}</div>}
    </div>
  );
}
