"use client";

import { use, useEffect, useState } from "react";
import { Check, Loader2, PenLine } from "lucide-react";
import SignaturePad from "@/components/site/SignaturePad";
import type { SignPageDTO } from "@/lib/siteDocs/incidentSign";

// The person involved in an incident (or a witness) reads the report and signs it (Ilies, 8 Dec 2026: "a way for the guy
// affected to sign the report.. similar to how we do swms"). Opened from a one-off link the owner made - no login.
const card = "rounded-2xl border border-edge bg-panel p-4";
const primary = "flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-3 text-base font-semibold text-white disabled:opacity-50";

export default function SignIncidentPage({ params: paramsP }: { params: Promise<{ secret: string }> }) {
  const { secret } = use(paramsP);
  const api = `/api/site/sign/${encodeURIComponent(secret)}`;
  const [page, setPage] = useState<SignPageDTO | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [agrees, setAgrees] = useState<boolean | null>(null);
  const [statement, setStatement] = useState("");
  const [ack, setAck] = useState(false);
  const [sig, setSig] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    fetch(api, { cache: "no-store" }).then(async (r) => {
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return setLoadError(j.error ?? "This link couldn't be opened.");
      setPage(j.page); setName(j.page.forName ?? "");
    }).catch(() => setLoadError("No signal - try again."));
  }, [api]);

  async function send() {
    setBusy(true); setError(null);
    const r = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, agrees, statement, ack, signature: sig }) }).catch(() => null);
    setBusy(false);
    if (!r) return setError("No signal - try again.");
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return setError(j.error ?? "That didn't go through - try again.");
    setDone(j.number ?? "");
  }

  if (loadError) return <Shell><div className={card}><p className="text-base text-gray-200">{loadError}</p></div></Shell>;
  if (!page) return <Shell><p className="text-sm text-gray-400">Loading…</p></Shell>;
  if (done !== null) return <Shell><div className={card}><p className="flex items-center gap-2 text-lg font-semibold text-green-300"><Check size={22} /> Signed - thank you.</p><p className="mt-2 text-sm text-gray-300">Your signature is kept with incident report {done}. You can close this page.</p></div></Shell>;
  if (page.state !== "OPEN") {
    const why = page.state === "SIGNED" ? "This report has already been signed on this link." : page.state === "CANCELLED" ? "This signing link was cancelled." : "This signing link has run out.";
    return <Shell><div className={card}><p className="text-base text-gray-200">{why}</p><p className="mt-1 text-sm text-gray-400">Ask the office if you need a new one.</p></div></Shell>;
  }
  const missing = name.trim().length < 2 ? "Type your name." : agrees === null ? "Pick one: true account, or you don't agree." : agrees === false && statement.trim().length < 3 ? "Say what you don't agree with." : !ack ? "Tick that you've read it." : !sig ? "Sign in the white box." : null;
  const row = (k: string, v: string) => <div className="border-b border-edge py-2 last:border-0"><div className="text-xs uppercase tracking-wide text-gray-500">{k}</div><div className="whitespace-pre-wrap text-base text-gray-100">{v || "-"}</div></div>;
  return (
    <Shell>
      <div className={card}>
        <div className="text-xs uppercase tracking-wide text-gray-500">Incident report {page.number}</div>
        <div className="mt-1 text-base text-gray-200">For <span className="font-semibold">{page.forName}</span> - {page.roleLabel.toLowerCase()}</div>
      </div>
      <div className={card}>
        {row("Site", page.project)}
        {row("When", page.when)}
        {row("Where on site", page.where)}
        {row("Type", page.type)}
        {page.injury && row("Treatment", page.injury.treatment)}
        {page.injury && row("Body part", page.injury.bodyPart)}
        {row("What happened", page.whatHappened)}
        {row("Done straight away", page.doneStraightAway)}
      </div>
      <div className={card}>
        <h2 className="mb-2 text-base font-semibold text-gray-100">Your answer</h2>
        {[{ v: true, l: "This is a true account" }, { v: false, l: "I don't agree with it" }].map((o) => (
          <button key={String(o.v)} type="button" aria-pressed={agrees === o.v} onClick={() => setAgrees(o.v)}
            className={`mb-2 flex min-h-[3.25rem] w-full items-center gap-3 rounded-xl border px-3 text-left text-base font-semibold ${agrees === o.v ? "border-brand-400 bg-brand-600/20 text-white" : "border-edge text-gray-200"}`}>
            <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border ${agrees === o.v ? "border-brand-400 bg-brand-500 text-white" : "border-gray-500"}`}>{agrees === o.v && <Check size={16} />}</span>{o.l}
          </button>
        ))}
        <label className="mt-2 block text-sm text-gray-300">Your own words {agrees === false ? "(what you don't agree with)" : "(optional)"}</label>
        <textarea className="mt-1 min-h-[110px] w-full rounded-xl border border-edge bg-panel2 px-3 py-2 text-base text-gray-100" maxLength={2000} value={statement} onChange={(e) => setStatement(e.target.value)} />
        <label className="mt-3 block text-sm text-gray-300">Your name</label>
        <input className="mt-1 w-full rounded-xl border border-edge bg-panel2 px-3 py-2 text-base text-gray-100" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
        <button type="button" onClick={() => setAck(!ack)} aria-pressed={ack} className="mt-3 flex w-full items-start gap-3 text-left text-sm text-gray-200">
          <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded border ${ack ? "border-brand-400 bg-brand-500 text-white" : "border-gray-500"}`}>{ack && <Check size={16} />}</span>{page.declaration}
        </button>
      </div>
      <div className={card}>
        <SignaturePad label="Your signature" onChange={setSig} />
      </div>
      {error && <div className="rounded-xl bg-red-900/30 px-4 py-3 text-sm text-red-300">{error}</div>}
      <div className="sticky bottom-0 -mx-4 border-t border-edge bg-panel/95 px-4 pb-4 pt-3 backdrop-blur">
        <button className={primary} disabled={!!missing || busy} onClick={send}>{busy ? <Loader2 size={20} className="animate-spin" /> : <PenLine size={20} />} {busy ? "Signing…" : "Sign the report"}</button>
        <p className={`mt-1.5 text-center text-xs ${missing ? "text-amber-300" : "text-gray-500"}`}>{missing ?? "Your signature can't be changed after."}</p>
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto min-h-screen max-w-lg space-y-3 bg-canvas px-4 py-4">
      <div className="flex items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.png" alt="Lobos" className="h-9 w-auto" />
        <div className="text-base font-semibold text-gray-100">Sign the incident report</div>
      </div>
      {children}
    </main>
  );
}
