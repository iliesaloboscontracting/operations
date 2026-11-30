"use client";

import { useCallback, useEffect, useState } from "react";
import { Smartphone } from "lucide-react";
import { apiFetch, serverErrorMessage } from "@/lib/apiFetch";

// Phones (30 Nov 2026, Ilies: "approve the phone sign-in rule"; lib/phoneLock): each crew phone signs in its owner only.
// The office sees who each phone is set up for and releases one (with a reason) when it changes hands - the next person
// to sign in on it becomes its owner. Phones show as their last 4 characters only. Managers / Admins release; the
// coordinator reads the list (the Sign-ins page's own rule).
type Phone = { ref: string; phone: string; owner: string; status: "BOUND" | "PENDING" | "FROM_SIGN_INS"; since: string | null; lastUsed: string | null; people: number };
type Event = { at: string; action: string; phone: string; name: string | null; reason: string | null; by: string };

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-AU", { timeZone: "Australia/Sydney", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "-");
const STATUS: Record<Phone["status"], string> = { BOUND: "Set up", PENDING: "New phone - waiting to confirm", FROM_SIGN_INS: "From its sign-ins" };
const ACTION: Record<string, string> = {
  RELEASED: "Released by the office", REPLACED: "Let go - they moved to a new phone", NOT_CONFIRMED: "New-phone sign-in not confirmed - let go",
  CONFIRMED: "New phone confirmed", NEW_PHONE: "New phone - waiting", NEW_PHONE_OUT: "Signed out from a new phone - held", AT_ONCE: "Two at once - held",
};

export default function PhonesPanel({ canEdit }: { canEdit: boolean }) {
  const [data, setData] = useState<{ phones: Phone[]; history: Event[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [releasing, setReleasing] = useState<Phone | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const load = useCallback(async () => {
    const res = await apiFetch("/api/attendance/phones");
    if (!res.ok) return setError(await serverErrorMessage(res, "Couldn't load the phones."));
    setError(null);
    setData(await res.json());
  }, []);
  useEffect(() => { if (open && !data) load(); }, [open, data, load]);

  async function release() {
    if (!releasing) return;
    setBusy(true);
    setError(null);
    const res = await apiFetch("/api/attendance/phones", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ref: releasing.ref, reason }) });
    setBusy(false);
    if (!res.ok) return setError(await serverErrorMessage(res, "Couldn't release the phone."));
    setDone((await res.json()).message ?? "Released.");
    setReleasing(null);
    setReason("");
    load();
  }

  const shown = (data?.phones ?? []).filter((p) => !q.trim() || p.owner.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <section className="min-w-0" data-testid="phones-panel">
      <button className="mb-1 flex w-full items-center justify-between gap-2 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
        <h2 className="flex items-center gap-1.5 text-sm font-semibold text-gray-200"><Smartphone size={14} /> Phones{data ? ` (${data.phones.length})` : ""}</h2>
        <span className="text-xs text-brand-300">{open ? "Hide" : "Show"}</span>
      </button>
      <p className="mb-2 text-xs text-gray-500">Each phone signs in its owner only. Someone else on it is told to ask their supervisor to tick them in. A new phone for someone who already has one waits for the supervisor (or, at the office, yard or a truck, for you) to confirm. Release a phone when it changes hands.</p>
      {open && (
        <>
          {error && <div className="mb-2 rounded-md bg-red-900/30 px-3 py-2 text-xs text-red-300">{error}</div>}
          {done && <div className="mb-2 rounded-md bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">{done}</div>}
          {!data ? (
            !error && <p className="text-xs text-gray-500">Loading...</p>
          ) : (
            <>
              <input className="mb-2 w-full rounded-lg border border-edge bg-panel2 px-2.5 py-1.5 text-sm text-gray-200 placeholder:text-gray-500" placeholder="Find a name" value={q} onChange={(e) => setQ(e.target.value)} />
              <ul className="max-h-96 divide-y divide-edge/60 overflow-y-auto rounded-xl border border-edge bg-panel">
                {shown.length === 0 && <li className="px-3 py-2 text-xs text-gray-500">No phones.</li>}
                {shown.map((p) => (
                  <li key={p.ref} className="px-3 py-2 text-xs" data-testid="phone-row">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-sm text-gray-100">{p.owner || "Someone"}</div>
                        <div className="text-gray-400">
                          Phone {p.phone} · <span className={p.status === "PENDING" ? "text-amber-300" : ""}>{STATUS[p.status]}</span> · last used {when(p.lastUsed)}
                        </div>
                        <div className={p.people > 1 ? "text-amber-300" : "text-gray-500"}>{p.people} {p.people === 1 ? "person" : "people"} signed in on it (60 days)</div>
                      </div>
                      {canEdit && (
                        <button className="shrink-0 rounded-lg border border-edge px-2 py-1 text-xs text-gray-300 hover:bg-panel2" onClick={() => { setReleasing(p); setReason(""); setDone(null); }}>
                          Release phone
                        </button>
                      )}
                    </div>
                    {releasing?.ref === p.ref && (
                      <div className="mt-2 space-y-1.5 rounded-lg border border-edge bg-panel2/40 p-2">
                        <label className="block text-gray-400">
                          Why? (kept with the change)
                          <input className="mt-0.5 w-full rounded-md border border-edge bg-panel2 px-2 py-1 text-sm text-gray-200" value={reason} maxLength={200} autoFocus onChange={(e) => setReason(e.target.value)} placeholder="e.g. New phone, gave this one to his son" />
                        </label>
                        <div className="flex gap-2">
                          <button className="rounded-lg bg-brand-600 px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-50" disabled={busy || reason.trim().length < 3} onClick={release}>Release</button>
                          <button className="rounded-lg border border-edge px-2.5 py-1 text-xs text-gray-300" onClick={() => setReleasing(null)}>Cancel</button>
                        </div>
                        <p className="text-gray-500">The next person to sign in on it becomes its owner.</p>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              {data.history.length > 0 && (
                <details className="mt-2 text-xs text-gray-400">
                  <summary className="cursor-pointer text-gray-300">History ({data.history.length})</summary>
                  <ul className="mt-1 space-y-1">
                    {data.history.map((e, i) => (
                      <li key={i}>{when(e.at)} · phone {e.phone} · {ACTION[e.action] ?? e.action}{e.name ? ` (${e.name})` : ""}{e.reason ? ` - ${e.reason}` : ""} · {e.by}</li>
                    ))}
                  </ul>
                </details>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
