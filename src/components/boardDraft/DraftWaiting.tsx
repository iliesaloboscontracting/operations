"use client";

// The owner's side of board drafts on the live board (Ilies, 2 Dec 2026): a banner "Alex's draft waiting" for the day on
// the board, and the warning before he sends that day's sheet ("confirm or discard first", one tap to go anyway). Only
// the owner asks (/api/board-drafts/summary refuses every other office login); nothing shows when drafts are off.
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { LayoutGrid } from "lucide-react";
import { useAutoRefresh } from "@/lib/useAutoRefresh";
import { changesWord, firstName } from "@/lib/boardDraft/rules";

export type WaitingDraft = { id: string; date: string; status: string; createdBy: string; changes: number; open: boolean };

export function useDraftWaiting(date: string, owner: boolean) {
  const [waiting, setWaiting] = useState<WaitingDraft | null>(null);
  const load = useCallback(() => {
    if (!owner) { setWaiting(null); return; }
    fetch(`/api/board-drafts/summary?date=${date}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => setWaiting(((b?.drafts ?? []) as WaitingDraft[]).find((d) => d.open && d.changes > 0) ?? null))
      .catch(() => setWaiting(null));
  }, [date, owner]);
  useEffect(load, [load]);
  useAutoRefresh(load);
  // Before the day's sheet goes out: true = go ahead.
  const confirmSend = () =>
    !waiting || window.confirm(`${firstName(waiting.createdBy)}'s draft waiting - confirm or discard first.\n\n${changesWord(waiting.changes)} drafted for this day aren't on the board yet. Send the sheet anyway?`);
  return { waiting, confirmSend };
}

export function DraftWaitingBanner({ draft }: { draft: WaitingDraft | null }) {
  if (!draft) return null;
  const who = firstName(draft.createdBy);
  return (
    <div className="flex flex-wrap items-center gap-2 border-y border-amber-500/40 bg-amber-500/10 px-4 py-1.5 text-xs text-amber-100">
      <LayoutGrid size={14} className="text-amber-300" />
      <span><b>{who}&apos;s draft waiting</b> for this day - {changesWord(draft.changes)}{draft.status === "READY" ? ", ready for you" : draft.status === "SENT_BACK" ? ", sent back to him" : ", still drafting"}. Not on the board until you confirm.</span>
      <Link href={`/board-draft?date=${draft.date}`} className="ml-auto rounded-md bg-amber-500 px-2 py-0.5 font-semibold text-black hover:bg-amber-400">Review draft</Link>
    </div>
  );
}
