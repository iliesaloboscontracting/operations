"use client";

import { useCallback, useEffect, useState } from "react";
import { Camera, Check, Loader2 } from "lucide-react";
import SiteBrand from "@/components/site/SiteBrand";
import { serverErrorMessage } from "@/lib/apiFetch";
import { deviceId, hoursPass, ME_KEY, store, type HoursPass } from "@/lib/signinDevice";
import { resizePhoto } from "@/lib/imageResize";
import { TICKET_KINDS } from "@/lib/compliance/rules";
import { NO_TICKET_PASS, SEND_LIMITS } from "@/lib/people/rules";

// My tickets (Ilies, 8 Dec 2026: ticket and licence photos - "Worker sends from phone"): the phone owner's own tickets
// and licences, and a photo of one sent for the office to check. Proven by the "my hours" pass this phone got from a
// sign-in on a supervisor's QR (in the request body only). Shows names, expiry dates and "photo on file" - never a
// ticket number, an address or anyone else.

type Ticket = { id: string; label: string; expiryDate: string | null; state: string; hasPhoto: boolean };
type Sent = { id: string; at: string; what: string; status: string; statusText: string; reason: string | null };
type Mine = { name: string; tickets: Ticket[]; sent: Sent[] };

const fmt = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });

export default function MyTicketsPage() {
  const [pass, setPass] = useState<HoursPass | null>(null);
  const [ready, setReady] = useState(false);
  const [mine, setMine] = useState<Mine | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pick, setPick] = useState<{ ticketId?: string; kind?: string; label: string } | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [sentOk, setSentOk] = useState(false);
  const [newKind, setNewKind] = useState("");

  useEffect(() => {
    setPass(hoursPass(store(ME_KEY)));
    setReady(true);
  }, []);

  const call = useCallback(async (p: HoursPass, extra: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/site/in/tickets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pass: p.pass, deviceId: deviceId(), ...extra }),
      });
      if (!res.ok) throw new Error(await serverErrorMessage(res, "Couldn't reach the office - check your signal and try again."));
      setMine((await res.json()).mine);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => { if (pass) call(pass, { action: "LIST" }); }, [pass, call]);

  async function choose(f: File | undefined) {
    if (!f) return;
    setError(null);
    try {
      setPhoto(await resizePhoto(f, 2000, 0.85));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function send() {
    if (!pass || !pick || !photo) return;
    const ok = await call(pass, { action: "SEND", ...(pick.ticketId ? { ticketId: pick.ticketId } : { kind: pick.kind }), note, dataUrl: photo });
    if (ok) { setPick(null); setPhoto(null); setNote(""); setSentOk(true); }
  }

  const btn = "flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-base font-semibold disabled:opacity-50";
  return (
    <div className="mx-auto min-h-screen max-w-md px-4 pb-10 pt-5">
      <div className="mb-5 flex items-center justify-between">
        <SiteBrand />
        <span className="text-sm text-gray-400">My tickets</span>
      </div>
      {!ready ? null : !pass ? (
        <div className="rounded-xl border border-edge bg-panel p-5 text-center text-sm text-gray-300" data-testid="my-tickets-no-pass">{NO_TICKET_PASS}</div>
      ) : !mine && busy ? (
        <div className="py-16 text-center text-gray-500"><Loader2 className="mx-auto animate-spin" /></div>
      ) : !mine ? (
        <div className="rounded-lg bg-red-900/30 px-3 py-2 text-sm text-red-300">{error ?? "Couldn't load your tickets."}</div>
      ) : pick ? (
        <div className="space-y-4" data-testid="my-tickets-send">
          <h1 className="text-lg font-semibold text-gray-100">Photo of: {pick.label}</h1>
          <p className="text-sm text-gray-400">Take it flat, in good light, with the whole card showing. Front first - send the back as another photo if it has details on it.</p>
          <label className={`${btn} cursor-pointer border border-edge bg-panel text-gray-100`}>
            <Camera size={20} /> {photo ? "Take it again" : "Take photo"}
            <input type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => choose(e.target.files?.[0])} />
          </label>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {photo && <img src={photo} alt="Your ticket photo" className="w-full rounded-xl border border-edge" />}
          <label className="block text-sm text-gray-300">Note for the office (optional)</label>
          <input className="w-full rounded-xl border border-edge bg-panel2 px-3 py-2 text-base text-gray-100" maxLength={SEND_LIMITS.note} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. renewed last week" />
          {error && <div className="rounded-lg bg-red-900/30 px-3 py-2 text-sm text-red-300">{error}</div>}
          <button className={`${btn} bg-brand-600 text-white`} disabled={!photo || busy} onClick={send}>
            {busy ? <Loader2 size={20} className="animate-spin" /> : <Check size={20} />} {busy ? "Sending…" : "Send to the office"}
          </button>
          <button className="w-full py-2 text-sm text-gray-400" onClick={() => { setPick(null); setPhoto(null); setNote(""); setError(null); }}>Cancel</button>
        </div>
      ) : (
        <div className="space-y-4" data-testid="my-tickets">
          <h1 className="text-xl font-semibold text-gray-100">{mine.name}&apos;s tickets</h1>
          {sentOk && <div className="rounded-xl bg-emerald-500/15 px-4 py-3 text-sm text-emerald-300">Sent - the office will check it and add it to your record.</div>}
          {error && <div className="rounded-lg bg-red-900/30 px-3 py-2 text-sm text-red-300">{error}</div>}
          <div className="divide-y divide-edge rounded-2xl border border-edge bg-panel">
            {mine.tickets.length === 0 && <div className="px-4 py-3 text-sm text-gray-400">No tickets on your record yet - add one below.</div>}
            {mine.tickets.map((t) => (
              <div key={t.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-gray-100">{t.label}</div>
                  <div className={`text-xs ${t.state === "EXPIRED" ? "text-red-300" : t.state === "EXPIRING" ? "text-amber-300" : "text-gray-400"}`}>
                    {t.expiryDate ? `${t.state === "EXPIRED" ? "Expired" : "Expires"} ${fmt(t.expiryDate)}` : "No expiry date"} · {t.hasPhoto ? "Photo on file" : "No photo yet"}
                  </div>
                </div>
                <button className="shrink-0 rounded-lg border border-edge px-3 py-2 text-sm font-medium text-brand-300" onClick={() => { setSentOk(false); setPick({ ticketId: t.id, label: t.label }); }}>
                  <Camera size={14} className="mr-1 inline" /> Send photo
                </button>
              </div>
            ))}
          </div>
          <div className="rounded-2xl border border-edge bg-panel p-4">
            <div className="mb-2 text-sm font-semibold text-gray-100">Got a ticket that isn&apos;t listed?</div>
            <select className="w-full rounded-xl border border-edge bg-panel2 px-3 py-2 text-base text-gray-100" value={newKind} onChange={(e) => setNewKind(e.target.value)}>
              <option value="">Pick what it is…</option>
              {TICKET_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
            <button className={`${btn} mt-2 border border-edge text-brand-300`} disabled={!newKind} onClick={() => { setSentOk(false); setPick({ kind: newKind, label: TICKET_KINDS.find(([k]) => k === newKind)?.[1] ?? "Ticket" }); }}>
              <Camera size={18} /> Send a photo of it
            </button>
          </div>
          {mine.sent.length > 0 && (
            <div>
              <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-500">What you&apos;ve sent</div>
              <div className="divide-y divide-edge rounded-2xl border border-edge bg-panel">
                {mine.sent.map((s) => (
                  <div key={s.id} className="px-4 py-2.5 text-sm">
                    <div className="flex justify-between gap-2"><span className="text-gray-200">{s.what}</span><span className="text-xs text-gray-500">{new Date(s.at).toLocaleDateString("en-AU", { day: "numeric", month: "short" })}</span></div>
                    <div className={`text-xs ${s.status === "REJECTED" ? "text-amber-300" : s.status === "CONFIRMED" ? "text-emerald-300" : "text-gray-400"}`}>{s.statusText}{s.reason ? `: ${s.reason}` : ""}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
          <a href="/site/in/hours" className="block text-center text-sm text-brand-300">My hours</a>
        </div>
      )}
    </div>
  );
}
