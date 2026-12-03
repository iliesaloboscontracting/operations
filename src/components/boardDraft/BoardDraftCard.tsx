"use client";

// "Board drafts" (Ilies, 2 Dec 2026) - the coordinator's dashboard card: each open draft (today on) with how many
// changes and where it stands - drafting, waiting for Ilies, sent back with his note - and the ones decided in the last
// few days. Nothing shows for a login the API refuses (or when BOARD_DRAFTS=off).
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { LayoutGrid } from "lucide-react";
import { useAutoRefresh } from "@/lib/useAutoRefresh";
import { changesWord, draftHeading, partWord } from "@/lib/boardDraft/rules";
import { todaySydney } from "@/lib/today";

type Row = { id: string; date: string; status: string; changes: number; applied: number; note: string | null; open: boolean };

const STATUS: Record<string, { text: string; cls: string }> = {
  OPEN: { text: "Drafting - not sent to Ilies yet", cls: "text-gray-400" },
  READY: { text: "Waiting for Ilies", cls: "text-amber-300" },
  APPLYING: { text: "Ilies is confirming it", cls: "text-amber-300" },
  SENT_BACK: { text: "Sent back", cls: "text-red-300" },
  CONFIRMED: { text: "Confirmed - on the live board", cls: "text-emerald-300" },
  DISCARDED: { text: "Discarded", cls: "text-gray-500" },
  STOPPED: { text: "Ilies's confirm stopped part way", cls: "text-red-300" }, // BD-001
  PARTIAL: { text: "Partly confirmed", cls: "text-amber-300" },
};

export default function BoardDraftCard() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const load = useCallback(() => {
    fetch("/api/board-drafts/summary").then((r) => (r.ok ? r.json() : null)).then((b) => setRows(b?.drafts ?? null)).catch(() => setRows(null));
  }, []);
  useEffect(load, [load]);
  useAutoRefresh(load);
  if (!rows) return null;
  const waiting = rows.filter((r) => r.open).length;
  const today = todaySydney();
  const firstOpen = rows.find((r) => r.open && r.date > today); // the header opens that draft's day (else the next working day)
  return (
    <div className="rounded-xl border border-edge bg-panel p-4 shadow-soft">
      <Link href={firstOpen ? `/board-draft?date=${firstOpen.date}` : "/board-draft"} className="mb-2 flex items-center gap-2 font-semibold text-gray-100 hover:text-white">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-500/10 text-brand-400"><LayoutGrid size={18} /></span>
        Board drafts
        <span className={`ml-auto rounded-full px-2 py-0.5 text-xs font-bold ${waiting ? "bg-amber-500 text-black" : "bg-panel2 text-gray-400"}`}>{waiting}</span>
      </Link>
      {rows.length === 0 ? (
        <p className="text-sm text-gray-500">No drafts - plan a day&apos;s board and send it to Ilies to confirm.</p>
      ) : (
        <ul className="space-y-1.5">
          {rows.slice(0, 6).map((r) => {
            const s = STATUS[r.status] ?? { text: r.status, cls: "text-gray-400" };
            return (
              <li key={r.id}>
                <Link href={`/board-draft?date=${r.date}`} className="block text-sm hover:underline">
                  <span className={`font-semibold ${r.date <= today ? "text-red-300" : "text-gray-100"}`}>{draftHeading(r.date, today)}</span>
                  <span className="ml-1 text-gray-300">- {changesWord(r.changes)}</span>
                  <span className={`ml-1 text-xs ${s.cls}`}>- {s.text}</span>
                  {(r.status === "STOPPED" || r.status === "PARTIAL") && <span className="block text-xs text-gray-400">{partWord(r.applied, r.changes)}.</span>}
                  {r.status === "SENT_BACK" && r.note && <span className="block truncate text-xs text-gray-400">&ldquo;{r.note}&rdquo;</span>}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
