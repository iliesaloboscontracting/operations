"use client";

import { use, useCallback, useEffect, useState } from "react";
import { Check, Loader2, PenLine, ThumbsDown, X } from "lucide-react";
import SignaturePad from "@/components/site/SignaturePad";
import type { ClientDocketDTO, ClientPageDTO } from "@/lib/variations/signLinkRules";

// The client signs Lobos's variation / day dockets from a link (Ilies, 16 Dec 2026: "send them a link they click on and when
// they open it up it brings them to the dockets we need signed. they sign and the links closes"). No login - the one-off
// link is the key. Each docket: sign it, or "Don't agree" with a reason. No prices anywhere.
const card = "rounded-2xl border border-edge bg-panel p-4";
const primary = "flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-3 text-base font-semibold text-white disabled:opacity-50";
const input = "mt-1 w-full rounded-xl border border-edge bg-panel2 px-3 py-2 text-base text-gray-100";
const dayText = (d: string) => new Date(`${d}T00:00:00.000Z`).toLocaleDateString("en-AU", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" });

export default function ClientSignPage({ params: paramsP }: { params: Promise<{ secret: string }> }) {
  const { secret } = use(paramsP);
  const api = `/api/site/vsign/${encodeURIComponent(secret)}`;
  const [page, setPage] = useState<ClientPageDTO | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [position, setPosition] = useState("");
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await fetch(api, { cache: "no-store" }).catch(() => null);
    if (!r) return setLoadError("No signal - try again.");
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return setLoadError(j.error ?? "This link couldn't be opened.");
    setLoadError(null);
    setPage(j.page);
    const next = (j.page as ClientPageDTO).dockets.find((d) => d.state === "OPEN");
    setOpen(next ? next.n : null);
  }, [api]);
  useEffect(() => { void load(); }, [load]);

  // VSL-009 (Ilies approved 16 Dec 2026): a photo's address holds a 10-minute ticket. Fresh ones are fetched when the page
  // comes back into view (tab / app switched back, phone unlocked) and every 8 minutes while it's open - without moving
  // the client off the docket they're on or touching what they've typed.
  const hasPhotos = !!page?.dockets.some((d) => d.photos.length > 0);
  const renew = useCallback(async () => {
    const r = await fetch(api, { cache: "no-store" }).catch(() => null);
    if (!r?.ok) return;
    const j = await r.json().catch(() => null);
    if (j?.page) setPage(j.page);
  }, [api]);
  useEffect(() => {
    if (!hasPhotos) return;
    const seen = () => { if (document.visibilityState === "visible") void renew(); };
    document.addEventListener("visibilitychange", seen);
    window.addEventListener("focus", seen);
    const t = window.setInterval(() => { if (document.visibilityState === "visible") void renew(); }, 8 * 60_000);
    return () => { document.removeEventListener("visibilitychange", seen); window.removeEventListener("focus", seen); window.clearInterval(t); };
  }, [hasPhotos, renew]);

  if (loadError) return <Shell><div className={card}><p className="text-base text-gray-200">{loadError}</p></div></Shell>;
  if (!page) return <Shell><p className="text-sm text-gray-400">Loading…</p></Shell>;
  if (page.state !== "OPEN") return <Shell><div className={card}><p className="text-base text-gray-200">{page.message}</p></div></Shell>;
  const waiting = page.dockets.filter((d) => d.state === "OPEN").length;
  return (
    <Shell>
      <div className={card}>
        <div className="text-xs uppercase tracking-wide text-gray-500">Variation / day dockets to sign</div>
        <div className="mt-1 text-lg font-semibold text-gray-100">{page.project}</div>
        {page.address && <div className="text-sm text-gray-300">{page.address}</div>}
        <div className="mt-1 text-sm text-gray-400">{[page.client && `Client: ${page.client}`, page.jobNo && `Job ${page.jobNo}`].filter(Boolean).join(" · ")}</div>
        {page.lobos && <div className="mt-2 text-sm text-gray-300">Signed for Lobos Contracting by <span className="font-semibold">{page.lobos.name}</span>{page.lobos.position ? ` (${page.lobos.position})` : ""}.</div>}
        <div className="mt-2 text-sm text-gray-400">{waiting ? `${waiting} of ${page.dockets.length} waiting for you.` : "Nothing left to sign."}{page.expiresAt ? ` This link works until ${new Date(page.expiresAt).toLocaleDateString("en-AU", { timeZone: "Australia/Sydney", day: "numeric", month: "short" })}.` : ""}</div>
      </div>
      {note && <div className="rounded-xl bg-green-900/30 px-4 py-3 text-sm text-green-300">{note}</div>}
      {page.dockets.map((d) => (
        <Docket key={d.n} d={d} total={page.dockets.length} open={open === d.n} onOpen={() => setOpen(open === d.n ? null : d.n)}
          api={api} declaration={page.declaration} name={name} setName={setName} position={position} setPosition={setPosition}
          done={async (msg) => { setNote(msg); await load(); window.scrollTo({ top: 0, behavior: "smooth" }); }} />
      ))}
    </Shell>
  );
}

function Docket(p: {
  d: ClientDocketDTO; total: number; open: boolean; onOpen: () => void; api: string; declaration: string;
  name: string; setName: (s: string) => void; position: string; setPosition: (s: string) => void; done: (msg: string) => Promise<void>;
}) {
  const { d } = p;
  const [mode, setMode] = useState<"SIGN" | "DECLINE">("SIGN");
  const [ack, setAck] = useState(false);
  const [sig, setSig] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = `Docket ${d.n} of ${p.total} - ${dayText(d.day)}${d.night ? " (night)" : ""}`;
  if (d.state !== "OPEN") {
    return (
      <div className={`${card} flex items-center gap-3`}>
        {d.state === "SIGNED" ? <Check size={20} className="shrink-0 text-green-300" /> : <X size={20} className="shrink-0 text-amber-300" />}
        <div><div className="text-sm font-semibold text-gray-100">{label}</div>
          <div className="text-sm text-gray-400">{d.state === "SIGNED" ? `Signed${d.signedBy ? ` by ${d.signedBy}` : ""}${d.docketNo ? ` - ${d.docketNo}` : ""}` : "You said you don't agree - Lobos will be in touch."}</div></div>
      </div>
    );
  }
  async function send() {
    setBusy(true); setError(null);
    const body = mode === "SIGN" ? { action: "SIGN", n: d.n, mark: d.mark, name: p.name, position: p.position, ack, signature: sig } : { action: "DECLINE", n: d.n, mark: d.mark, reason };
    const r = await fetch(p.api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    setBusy(false);
    if (!r) return setError("No signal - try again.");
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return setError(j.error ?? "That didn't go through - try again.");
    await p.done(j.signed ? `Signed - thank you. Lobos keeps it as ${j.signed}.` : "Thanks - Lobos has been told you don't agree with that docket.");
  }
  const missing = mode === "SIGN"
    ? (p.name.trim().length < 2 ? "Type your name." : p.position.trim().length < 2 ? "Type your position." : !ack ? "Tick that you've read it." : !sig ? "Sign in the white box." : null)
    : (reason.trim().length < 3 ? "Say why you don't agree." : null);
  const row = (k: string, v: React.ReactNode) => <div className="border-b border-edge py-2 last:border-0"><div className="text-xs uppercase tracking-wide text-gray-500">{k}</div><div className="whitespace-pre-wrap text-base text-gray-100">{v}</div></div>;
  return (
    <div className={card}>
      <button type="button" onClick={p.onOpen} className="flex w-full items-center justify-between text-left">
        <div><div className="text-sm font-semibold text-gray-100">{label}</div><div className="text-xs text-amber-300">Waiting for your signature</div></div>
        <span className="text-sm text-brand-300">{p.open ? "Hide" : "Open"}</span>
      </button>
      {p.open && (
        <div className="mt-3 space-y-3">
          <div>
            {row(d.preparedInOffice ? "Prepared in the office by" : "Lobos supervisor", d.supervisor)}
            {d.replaces && row("Corrects", `Docket ${d.replaces}`)}
            {d.ticks.length > 0 && row("Work type", d.ticks.join(", "))}
            {d.tasks.length > 0 && row("Work done", (
              <div className="space-y-2">
                {d.tasks.map((t) => (
                  <div key={t.n} className="rounded-lg bg-panel2 px-3 py-2">
                    <div>{t.description}</div>
                    <div className="text-sm text-gray-400">{[t.start && t.finish ? `${t.start} - ${t.finish}` : null, t.men ? `${t.men} ${t.men === 1 ? "man" : "men"}` : null, t.hours != null ? `${t.hours} hrs` : null].filter(Boolean).join(" · ")}</div>
                  </div>
                ))}
                <div className="text-sm text-gray-300">Total hours: {d.totalHours}</div>
              </div>
            ))}
            {d.items.length > 0 && row("Loads / materials", (
              <ul className="space-y-1">{d.items.map((x) => <li key={x.n}>{[x.qty, x.type].filter(Boolean).join(" ")}{x.comment ? ` - ${x.comment}` : ""}</li>)}</ul>
            ))}
            {d.note && row("Notes", d.note)}
            {d.photos.length > 0 ? row("Photos", (
              <div className="grid grid-cols-2 gap-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {d.photos.map((src, i) => <a key={i} href={src} target="_blank" rel="noreferrer"><img src={src} alt={`Photo ${i + 1}`} className="aspect-square w-full rounded-lg object-cover" /></a>)}
              </div>
            )) : d.photoCount > 0 ? row("Photos", `${d.photoCount} photo${d.photoCount === 1 ? "" : "s"} kept by Lobos (not shown here).`) : null}
          </div>
          <div className="flex gap-2">
            {(["SIGN", "DECLINE"] as const).map((m) => (
              <button key={m} type="button" aria-pressed={mode === m} onClick={() => { setMode(m); setError(null); }}
                className={`flex-1 rounded-xl border px-3 py-2 text-sm font-semibold ${mode === m ? "border-brand-400 bg-brand-600/20 text-white" : "border-edge text-gray-300"}`}>
                {m === "SIGN" ? "Sign it" : "Don't agree"}
              </button>
            ))}
          </div>
          {mode === "SIGN" ? (
            <div className="space-y-3">
              <div><label className="block text-sm text-gray-300">Your name</label><input className={input} maxLength={80} value={p.name} onChange={(e) => p.setName(e.target.value)} autoComplete="name" /></div>
              <div><label className="block text-sm text-gray-300">Your position (e.g. Site manager)</label><input className={input} maxLength={80} value={p.position} onChange={(e) => p.setPosition(e.target.value)} autoComplete="organization-title" /></div>
              <button type="button" onClick={() => setAck(!ack)} aria-pressed={ack} className="flex w-full items-start gap-3 text-left text-sm text-gray-200">
                <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded border ${ack ? "border-brand-400 bg-brand-500 text-white" : "border-gray-500"}`}>{ack && <Check size={16} />}</span>{p.declaration}
              </button>
              <SignaturePad label="Your signature" onChange={setSig} />
            </div>
          ) : (
            <div>
              <label className="block text-sm text-gray-300">What don&apos;t you agree with?</label>
              <textarea className={`${input} min-h-[110px]`} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
              <p className="mt-1 text-xs text-gray-500">Lobos will see your reason and get back to you. Leave prices out.</p>
            </div>
          )}
          {error && <div className="rounded-xl bg-red-900/30 px-4 py-3 text-sm text-red-300">{error}</div>}
          <button className={primary} disabled={!!missing || busy} onClick={send}>
            {busy ? <Loader2 size={20} className="animate-spin" /> : mode === "SIGN" ? <PenLine size={20} /> : <ThumbsDown size={20} />}
            {busy ? "Sending…" : mode === "SIGN" ? "Sign this docket" : "Send - I don't agree"}
          </button>
          <p className={`text-center text-xs ${missing ? "text-amber-300" : "text-gray-500"}`}>{missing ?? (mode === "SIGN" ? "Your signature can't be changed after." : "This docket comes off the link.")}</p>
        </div>
      )}
    </div>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto min-h-screen max-w-lg space-y-3 bg-canvas px-4 py-4">
      <div className="flex items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.png" alt="Lobos" className="h-9 w-auto" />
        <div className="text-base font-semibold text-gray-100">Lobos Contracting - sign dockets</div>
      </div>
      {children}
    </main>
  );
}
