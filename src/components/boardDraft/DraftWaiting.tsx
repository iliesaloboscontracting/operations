"use client";

// Board drafts on the live board (Ilies, 2 Dec 2026): a banner "Alex's draft waiting" for the day on the board, and the
// warning before that day's sheet is sent ("confirm or discard first", one tap to go anyway). The owner reviews it;
// since BD-009 (3 Dec 2026, Ilies: "warning for all Admins") every Admin / Manager login sees the same warning - the
// summary route gives them only the date, how many changes and where it stands, never the contents, and they can still
// send (a warning, not a block). Nothing shows when drafts are off or for a login the route refuses.
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { LayoutGrid } from "lucide-react";
import { useAutoRefresh } from "@/lib/useAutoRefresh";
import { changesWord, firstName, partWord } from "@/lib/boardDraft/rules";

export type WaitingDraft = { date: string; status: string; changes: number; applied: number; open: boolean; by: string };
type Row = { date: string; status: string; changes: number; applied?: number; open: boolean; createdBy?: string; by?: string };

export function useDraftWaiting(date: string, owner: boolean, officeLead = false) {
  const [waiting, setWaiting] = useState<WaitingDraft | null>(null);
  const watch = owner || officeLead;
  const load = useCallback(() => {
    if (!watch) { setWaiting(null); return; }
    fetch(`/api/board-drafts/summary?date=${date}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => {
        const d = ((b?.drafts ?? []) as Row[]).find((x) => x.open && x.changes > 0);
        setWaiting(d ? { date: d.date, status: d.status, changes: d.changes, applied: d.applied ?? 0, open: d.open, by: d.by ?? firstName(d.createdBy ?? "") } : null);
      })
      .catch(() => setWaiting(null));
  }, [date, watch]);
  useEffect(load, [load]);
  useAutoRefresh(load);
  // Before the day's sheet goes out: true = go ahead.
  const confirmSend = () =>
    !waiting || window.confirm(
      owner
        ? `${waiting.by}'s draft waiting - confirm or discard first.\n\n${changesWord(waiting.changes)} drafted for this day aren't on the board yet. Send the sheet anyway?`
        : `${waiting.by}'s draft waiting - Ilies hasn't confirmed or discarded it yet.\n\n${changesWord(waiting.changes)} drafted for this day aren't on the board. Send the sheet anyway?`,
    );
  return { waiting, confirmSend, owner };
}

const where = (d: WaitingDraft, owner: boolean) =>
  d.status === "READY" ? (owner ? ", ready for you" : ", waiting for Ilies")
    : d.status === "SENT_BACK" ? ", sent back"
    : d.status === "STOPPED" ? `, confirm stopped part way (${partWord(d.applied, d.changes)})`
    : d.status === "APPLYING" ? ", being confirmed"
    : ", still drafting";

export function DraftWaitingBanner({ draft, owner = true }: { draft: WaitingDraft | null; owner?: boolean }) {
  if (!draft) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 border-y border-amber-500/40 bg-amber-500/10 px-4 py-1.5 text-xs text-amber-100">
      <LayoutGrid size={14} className="text-amber-300" />
      <span><b>{draft.by}&apos;s draft waiting</b> for this day - {changesWord(draft.changes)}{where(draft, owner)}. Not on the board until {owner ? "you confirm" : "Ilies confirms"}.</span>
      {owner && <Link href={`/board-draft?date=${draft.date}`} className="ml-auto rounded-md bg-amber-500 px-2 py-0.5 font-semibold text-black hover:bg-amber-400">Review draft</Link>}
    </div>
  );
}
