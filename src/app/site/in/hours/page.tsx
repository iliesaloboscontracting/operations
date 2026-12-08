"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Loader2, Share2 } from "lucide-react";
import SiteBrand from "@/components/site/SiteBrand";
import { serverErrorMessage } from "@/lib/apiFetch";
import { deviceId, hoursPass, ME_KEY, store, type HoursPass } from "@/lib/signinDevice";
import { dayLabel, FLAG_TEXT, hoursText, lineTimes, lunchText, NO_PASS, shareText, timesText, type MyFlag, type MyWeek } from "@/lib/myHours/rules";

// My hours (Ilies, 30 Nov 2026: "approve the my hours plan with share"): the phone owner's own week - this week and the
// 4 before it, Monday to Sunday - exactly as the office's timesheet has it (the approved one once the office locks the
// week). Read only. The pass is what a supervisor-QR sign-in on this phone gave it; it goes in the request body only.
// "Share my week" builds plain text here from what the server sent - nothing else goes in it. Hours only, never money.

const WARN: MyFlag[] = ["NO_SIGN_OUT", "TO_CONFIRM", "CHECK"];

export default function MyHoursPage() {
  const [pass, setPass] = useState<HoursPass | null>(null);
  const [ready, setReady] = useState(false);
  const [week, setWeek] = useState<MyWeek | null>(null);
  const [want, setWant] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shared, setShared] = useState<string | null>(null);

  useEffect(() => {
    setPass(hoursPass(store(ME_KEY)));
    setReady(true);
  }, []);

  const load = useCallback(async (p: HoursPass, w: string | null) => {
    setBusy(true);
    setError(null);
    setShared(null);
    try {
      const res = await fetch("/api/site/in/hours", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "WEEK", pass: p.pass, deviceId: deviceId(), ...(w ? { week: w } : {}) }),
      });
      if (!res.ok) throw new Error(await serverErrorMessage(res, "Couldn't load your hours - check your signal and try again."));
      setWeek((await res.json()).week);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => { if (pass) load(pass, want); }, [pass, want, load]);

  async function share() {
    if (!week) return;
    const text = shareText(week);
    setShared(null);
    try {
      if (typeof navigator.share === "function") {
        await navigator.share({ title: `My hours – week of ${dayLabel(week.weekStart, true)}`, text });
        return;
      }
      await navigator.clipboard.writeText(text);
      setShared("Copied – paste it into a message.");
    } catch (e) {
      if ((e as Error)?.name === "AbortError") return; // they closed the share sheet
      try { await navigator.clipboard.writeText(text); setShared("Copied – paste it into a message."); } catch { setShared("Couldn't share or copy on this phone."); }
    }
  }

  return (
    <div className="mx-auto min-h-screen max-w-md px-4 pb-10 pt-5">
      <div className="mb-5 flex items-center justify-between">
        <SiteBrand />
        <span className="text-sm text-gray-400">My hours · <a href="/site/in/tickets" className="text-brand-300" data-testid="hours-to-tickets">My tickets</a></span>
      </div>
      {!ready ? null : !pass ? (
        <div className="rounded-xl border border-edge bg-panel p-5 text-center text-sm text-gray-300" data-testid="my-hours-no-pass">{NO_PASS}</div>
      ) : !week && busy ? (
        <div className="py-16 text-center text-gray-500"><Loader2 className="mx-auto animate-spin" /></div>
      ) : !week ? (
        <div className="rounded-lg bg-red-900/30 px-3 py-2 text-sm text-red-300">{error ?? "Couldn't load your hours."}</div>
      ) : (
        <div className="space-y-4" data-testid="my-hours">
          <div>
            <h1 className="text-xl font-semibold text-gray-100">{week.name}</h1>
            <div className="mt-2 flex items-center justify-between gap-2">
              <button aria-label="Earlier week" className="rounded-lg border border-edge bg-panel p-2 text-gray-200 disabled:opacity-30" disabled={!week.prevWeek || busy} onClick={() => setWant(week.prevWeek)}>
                <ChevronLeft size={20} />
              </button>
              <div className="text-center text-sm text-gray-300">
                Week of <span className="font-semibold text-gray-100">{dayLabel(week.weekStart, true)}</span>
                {busy && <Loader2 size={14} className="ml-1 inline animate-spin" />}
              </div>
              <button aria-label="Later week" className="rounded-lg border border-edge bg-panel p-2 text-gray-200 disabled:opacity-30" disabled={!week.nextWeek || busy} onClick={() => setWant(week.nextWeek)}>
                <ChevronRight size={20} />
              </button>
            </div>
          </div>
          {error && <div className="rounded-lg bg-red-900/30 px-3 py-2 text-sm text-red-300">{error}</div>}

          <div className={`rounded-xl px-4 py-3 text-sm ${week.status === "APPROVED" ? "bg-emerald-500/15 text-emerald-300" : "border border-edge bg-panel text-gray-300"}`} data-testid="my-hours-status">
            {week.statusText}
            {week.queryText && <span className="mt-1 block text-amber-300">{week.queryText}</span>}
          </div>

          <div className="divide-y divide-edge rounded-2xl border border-edge bg-panel">
            {week.days.map((d) => (
              <div key={d.date} className="px-4 py-3">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-sm font-semibold text-gray-100">{dayLabel(d.date)}</span>
                  {!d.lines.length && !d.travel.length && <span className="text-sm text-gray-500">{d.note ?? "–"}</span>}
                </div>
                {d.lines.map((l, i) => (
                  <div key={i} className="mt-1.5">
                    <div className="flex items-baseline justify-between gap-2 text-sm">
                      <span className="min-w-0 text-gray-200">{l.kind === "TIP_RUN" ? `Tip run – ${l.place}` : l.place}</span>
                      <span className="shrink-0 font-semibold text-gray-100">{l.hours == null ? "–" : hoursText(l.hours)}</span>
                    </div>
                    <div className="text-xs text-gray-400">
                      {lineTimes(l)}{l.kind === "SITE" && l.out && ` · ${lunchText(l.lunchMinutes)}`}
                    </div>
                    {l.flags.map((f) => (
                      <div key={f} className={`text-xs ${WARN.includes(f) ? "text-amber-300" : "text-gray-400"}`}>{FLAG_TEXT[f]}</div>
                    ))}
                  </div>
                ))}
                {d.travel.map((t, i) => (
                  <div key={`t${i}`} className="mt-1.5">
                    <div className="flex items-baseline justify-between gap-2 text-sm">
                      <span className="min-w-0 text-violet-200">{t.direction === "OUT" ? "Travel to" : "Travel home from"} {t.place}</span>
                      <span className="shrink-0 font-semibold text-violet-200">{t.hours == null ? "–" : hoursText(t.hours)}</span>
                    </div>
                    <div className="text-xs text-gray-400">{timesText(t.start, t.end).replace("no sign-out", "not ended")}</div>
                    {t.flags.map((f) => (
                      <div key={f} className={`text-xs ${WARN.includes(f) ? "text-amber-300" : "text-gray-400"}`}>{FLAG_TEXT[f]}</div>
                    ))}
                  </div>
                ))}
                {d.note && (d.lines.length > 0 || d.travel.length > 0) && <div className="mt-1 text-xs text-gray-400">{d.note}</div>}
              </div>
            ))}
          </div>

          <div className="rounded-2xl border border-edge bg-panel px-4 py-3">
            <div className="flex items-baseline justify-between text-base">
              <span className="text-gray-300">Week total</span>
              <span className="font-semibold text-gray-100" data-testid="my-hours-total">{hoursText(week.total)}</span>
            </div>
            {(week.travelTotal > 0 || week.days.some((d) => d.travel.length > 0)) && (
              <div className="mt-1 flex items-baseline justify-between text-sm">
                <span className="text-gray-400">Travel (separate)</span>
                <span className="text-violet-200">{hoursText(week.travelTotal)}</span>
              </div>
            )}
          </div>

          <button className="flex w-full items-center justify-center gap-2 rounded-2xl bg-brand-600 px-4 py-4 text-base font-semibold text-white disabled:opacity-50" disabled={busy} onClick={share} data-testid="my-hours-share">
            <Share2 size={18} /> Share my week
          </button>
          {shared && <p className="text-center text-sm text-emerald-300">{shared}</p>}
          <p className="text-center text-xs text-gray-500">Something wrong? Tell your supervisor or the office - only the office can change hours.</p>
        </div>
      )}
    </div>
  );
}
