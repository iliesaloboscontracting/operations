"use client";

// The coordinator's changes to this board day (9 Dec 2026, Ilies: "just let me know when alex has made changes to the
// board so theres no cross over"): on the owner's board only, a small strip when the coordinator changed the day being
// viewed in the last 2 hours - "Alex changed this day 5 times - last at 3:42pm" - with Show changes (his lines, newest
// first). The server decides who sees it (/api/board/coordinator-changes is the owner's only); nothing shows otherwise.
import { useCallback, useEffect, useState } from "react";
import { UserCog } from "lucide-react";
import { useAutoRefresh } from "@/lib/useAutoRefresh";

type Row = { by: string; count: number; last: string; text: string; lines: string[] };

export default function CoordinatorChanges({ date }: { date: string }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [open, setOpen] = useState(false);
  const load = useCallback(() => {
    fetch(`/api/board/coordinator-changes?date=${date}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => setRows(Array.isArray(b?.changes) ? b.changes : []))
      .catch(() => setRows([]));
  }, [date]);
  useEffect(() => { setOpen(false); load(); }, [load]);
  useAutoRefresh(load);
  if (!rows.length) return null;
  return (
    <div className="border-y border-sky-500/30 bg-sky-500/10 px-4 py-1.5 text-xs text-sky-100">
      {rows.map((r) => (
        <div key={r.by} className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <UserCog size={13} className="shrink-0 text-sky-300" />
          <span><b>{r.text}</b>. Check before you change the same jobs or send the sheet.</span>
          <button onClick={() => setOpen((o) => !o)} className="underline decoration-dotted hover:text-white">
            {open ? "Hide" : "Show"} changes
          </button>
        </div>
      ))}
      {open && (
        <ul className="mt-1 list-disc pl-6 text-sky-200/90">
          {rows.flatMap((r) => r.lines.map((l, i) => <li key={`${r.by}-${i}`}>{rows.length > 1 ? `${r.by}: ` : ""}{l}</li>))}
        </ul>
      )}
    </div>
  );
}
