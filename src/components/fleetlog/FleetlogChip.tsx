// The Fleetlog mark beside a truck sign-in (9 Dec 2026, READ ONLY): "Confirmed by Fleetlog", "Check: Fleetlog truck
// on 6:40 am - off 3:10 pm", "No Fleetlog trips". Information only - it never changes the sign-in or its hours.
import type { FleetlogBadge } from "@/lib/fleetlog/rules";

const TONE: Record<FleetlogBadge["status"], string> = {
  CONFIRMED: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
  CHECK: "border-amber-500/50 bg-amber-500/10 text-amber-300",
  NO_TRIPS: "border-amber-500/50 bg-amber-500/10 text-amber-300",
  OPEN: "border-sky-500/40 bg-sky-500/10 text-sky-300",
  UNCLEAR: "border-gray-500/50 bg-gray-500/10 text-gray-300",
};

export default function FleetlogChip({ badge, small = false }: { badge?: FleetlogBadge; small?: boolean }) {
  if (!badge) return null;
  return (
    <span
      className={`inline-block rounded-full border px-1.5 py-0.5 ${small ? "text-[9px]" : "text-[10px]"} font-semibold leading-tight ${TONE[badge.status] ?? TONE.CHECK}`}
      title="From the truck's Fleetlog trips - information only; the sign-in stays the record"
      data-testid="fleetlog-mark"
      data-status={badge.status}
    >
      {badge.status === "CONFIRMED" ? "✓ " : ""}{badge.text}
    </span>
  );
}
