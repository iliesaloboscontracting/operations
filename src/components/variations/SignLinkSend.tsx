"use client";

import { useState } from "react";
import { Check, Copy, Link2, Loader2, Mail, Share2, X } from "lucide-react";
import SignaturePad from "@/components/site/SignaturePad";
import { serverErrorMessage } from "@/lib/apiFetch";
import type { SentLinkDTO, SignLinkStateDTO } from "@/lib/variations/signLinkRules";

// "Send to client to sign" (Ilies, 16 Dec 2026): the panel that makes the link - on a supervisor's phone and in the office
// (the owner or Alex). On the phone the supervisor signs for Lobos first; from the office there is no Lobos signature (Ilies,
// 16 Dec 2026: "no signature require from office") - the docket says "Sent from the office by <name>". The client gets the
// address by whatever the sender shares it with (the system sends no email or SMS). Shared by the phone (VariationDrafts)
// and the office (UnsignedDrafts).
const primary = "flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-3 text-base font-semibold text-white disabled:opacity-50";
const secondary = "flex w-full items-center justify-center gap-2 rounded-xl border border-edge bg-panel px-4 py-3 text-base font-semibold text-gray-200 disabled:opacity-50";
const input = "mt-1 w-full rounded-xl border border-edge bg-panel2 px-3 py-2 text-base text-gray-100";
const shortDay = (iso: string) => new Date(iso).toLocaleDateString("en-AU", { timeZone: "Australia/Sydney", weekday: "short", day: "numeric", month: "short" });

export type Pick = { id: string; version: number; label: string };

export function SignLinkSend({ endpoint, picks, signer, office, defaultPosition, onDone, onClose }: {
  endpoint: string; picks: Pick[]; signer: string; office: boolean; defaultPosition: string; onDone: () => void; onClose: () => void;
}) {
  const [position, setPosition] = useState(defaultPosition);
  const [photos, setPhotos] = useState(false);
  const [sig, setSig] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<SentLinkDTO | null>(null);
  const [copied, setCopied] = useState(false);

  async function send() {
    setBusy(true); setError(null);
    const r = await fetch(endpoint, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(office
        ? { drafts: picks.map((p) => ({ id: p.id, version: p.version })), includePhotos: photos }
        : { drafts: picks.map((p) => ({ id: p.id, version: p.version })), includePhotos: photos, lobosPosition: position, lobosSignature: sig }),
    }).catch(() => null);
    setBusy(false);
    if (!r) return setError("No signal - nothing was sent. Try again.");
    if (!r.ok) return setError(await serverErrorMessage(r, "Couldn't make the link - try again."));
    setSent((await r.json()) as SentLinkDTO);
  }
  const message = sent ? `Hi,\n\nPlease sign the Lobos Contracting variation / day docket${sent.dockets === 1 ? "" : "s"} for ${sent.project} here:\n${sent.url}\n\nThe link works until ${shortDay(sent.expiresAt)}.\n\nThanks,\n${signer}` : "";
  async function copy() {
    if (!sent) return;
    await navigator.clipboard?.writeText(sent.url).then(() => setCopied(true)).catch(() => setError("Couldn't copy - press and hold the address to copy it."));
  }
  async function share() {
    if (!sent) return;
    if (navigator.share) await navigator.share({ title: "Variation docket to sign", text: message }).catch(() => undefined);
    else await copy();
  }

  if (sent) {
    return (
      <div className="space-y-3 rounded-2xl border border-green-500/40 bg-panel p-4">
        <p className="flex items-center gap-2 text-base font-semibold text-green-300"><Check size={20} /> Link made - {sent.dockets} docket{sent.dockets === 1 ? "" : "s"} for {sent.project}</p>
        <p className="text-sm text-gray-300">Send this to the client. It works until {shortDay(sent.expiresAt)}, then runs out. It&apos;s only shown now - copy or share it before you close this.</p>
        <div className="break-all rounded-xl border border-edge bg-panel2 px-3 py-2 font-mono text-xs text-gray-200" data-testid="vsign-url">{sent.url}</div>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className={secondary} onClick={copy}>{copied ? <Check size={18} /> : <Copy size={18} />} {copied ? "Copied" : "Copy"}</button>
          {office
            ? <a className={secondary} href={`mailto:?subject=${encodeURIComponent(`Variation docket to sign - ${sent.project}`)}&body=${encodeURIComponent(message)}`}><Mail size={18} /> Email</a>
            : <button type="button" className={secondary} onClick={share}><Share2 size={18} /> Share</button>}
        </div>
        {error && <div className="rounded-xl bg-red-900/30 px-4 py-3 text-sm text-red-300">{error}</div>}
        <button type="button" className={primary} onClick={onDone}>Done</button>
      </div>
    );
  }
  const missing = !picks.length ? "Tick the dockets to send." : office ? null : position.trim().length < 2 ? "Your position." : !sig ? "Sign for Lobos." : null;
  return (
    <div className="space-y-3 rounded-2xl border border-brand-500/40 bg-panel p-4">
      <div className="flex items-start justify-between gap-2">
        <h3 className="flex items-center gap-2 text-base font-semibold text-gray-100"><Link2 size={18} /> Send to client to sign</h3>
        <button type="button" aria-label="Close" className="p-1 text-gray-400" onClick={onClose}><X size={18} /></button>
      </div>
      <ul className="list-disc space-y-0.5 pl-5 text-sm text-gray-300">{picks.map((p) => <li key={p.id}>{p.label}</li>)}</ul>
      <p className="text-sm text-gray-400">{office ? "No Lobos signature from the office - the docket says it was sent from the office by you." : "You sign for Lobos now."} The client opens the link, reads each docket and signs it (or says they don&apos;t agree). Each signed docket gets its number straight away. While it&apos;s with the client, the draft can&apos;t be changed.</p>
      <div>
        <label className="block text-sm text-gray-300">{office ? "Sent from the office by" : "Signed for Lobos by"}</label>
        <div className="mt-1 rounded-xl border border-edge bg-panel2 px-3 py-2 text-base text-gray-200">{signer}</div>
      </div>
      {!office && (
        <div>
          <label className="block text-sm text-gray-300">Your position</label>
          <input className={input} maxLength={80} value={position} onChange={(e) => setPosition(e.target.value)} placeholder="e.g. Site supervisor" />
        </div>
      )}
      <button type="button" onClick={() => setPhotos(!photos)} aria-pressed={photos} className="flex w-full items-start gap-3 text-left text-sm text-gray-200">
        <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded border ${photos ? "border-brand-400 bg-brand-500 text-white" : "border-gray-500"}`}>{photos && <Check size={16} />}</span>
        Include photos (the client sees the docket&apos;s photos)
      </button>
      {!office && <SignaturePad label="Your signature (Lobos)" onChange={setSig} />}
      {error && <div className="rounded-xl bg-red-900/30 px-4 py-3 text-sm text-red-300">{error}</div>}
      <button type="button" className={primary} disabled={!!missing || busy} onClick={send}>{busy ? <Loader2 size={20} className="animate-spin" /> : <Link2 size={20} />} {busy ? "Making the link…" : "Make the link"}</button>
      <p className={`text-center text-xs ${missing ? "text-amber-300" : "text-gray-500"}`}>{missing ?? "The system doesn't email or text it - you send it."}</p>
    </div>
  );
}

// A draft's link: with the client (cancel it to change the draft), or what came back.
export function SignLinkBadge({ s, cancelEndpoint, onCancelled }: { s: SignLinkStateDTO; cancelEndpoint: string | null; onCancelled: () => void }) {
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function cancel() {
    if (!cancelEndpoint) return;
    setBusy(true); setError(null);
    const r = await fetch(cancelEndpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason }) }).catch(() => null);
    setBusy(false);
    if (!r) return setError("No signal - try again.");
    if (!r.ok) return setError(await serverErrorMessage(r, "Couldn't cancel it - try again."));
    setAsking(false); onCancelled();
  }
  const by = `${s.sentBy}${s.fromOffice ? " (office)" : ""}`;
  if (s.state !== "WITH_CLIENT") {
    const text = s.state === "DECLINED" ? <>Client didn&apos;t agree{s.at ? ` (${shortDay(s.at)})` : ""}: <span className="whitespace-pre-wrap text-gray-200">&ldquo;{s.reason}&rdquo;</span></>
      : s.state === "CANCELLED" ? <>Link cancelled{s.at ? ` ${shortDay(s.at)}` : ""}{s.reason ? `: ${s.reason}` : ""}</>
      : <>The link ran out {shortDay(s.expiresAt)} - send it again.</>;
    return <p className={`mt-2 rounded-lg px-3 py-2 text-sm ${s.state === "DECLINED" ? "bg-red-900/30 text-red-300" : "bg-panel2 text-gray-400"}`} data-testid="vsign-state">{text}</p>;
  }
  return (
    <div className="mt-2 rounded-lg bg-sky-900/30 px-3 py-2 text-sm text-sky-200" data-testid="vsign-state">
      With client - sent {shortDay(s.sentAt)} by {by}, expires {shortDay(s.expiresAt)}.
      {cancelEndpoint && !asking && <button type="button" className="ml-2 underline" onClick={() => setAsking(true)}>Cancel the link</button>}
      {asking && (
        <div className="mt-2 space-y-2">
          <input className={input} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why? (e.g. needs a change)" />
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className={secondary} disabled={busy} onClick={() => setAsking(false)}>Keep it</button>
            <button type="button" className="rounded-xl bg-red-700 px-3 py-3 text-sm font-semibold text-white disabled:opacity-40" disabled={busy || reason.trim().length < 3} onClick={cancel}>{busy ? "Cancelling…" : "Cancel link"}</button>
          </div>
        </div>
      )}
      {error && <p className="mt-1 text-red-300">{error}</p>}
    </div>
  );
}
