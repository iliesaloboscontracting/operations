import { NextRequest, NextResponse } from "next/server";
import { guardOrCoordinator } from "@/lib/auth";
import { viewJson } from "@/lib/coordinatorView";
import { withErrorHandling } from "@/lib/apiHandler";
import { daysBetween } from "@/lib/dates";
import { isDay } from "@/lib/calendarEvents/rules";
import { LIST_CAP, createEvent, listEvents } from "@/lib/calendarEvents/store";
import { guardEventEditor } from "@/lib/calendarEvents/guard";
import { readJsonBody } from "@/lib/jsonBody";

// Calendar events (Ilies approved 1 Dec 2026; lib/calendarEvents/). Events aren't jobs: no crew, no cost, never on the
// board, a day sheet, Day Review, sign-ins or Tracking.
// GET  ?from=YYYY-MM-DD&to=YYYY-MM-DD[&cancelled=1] -> the events in the range (the same access as /api/calendar:
//      Viewers and up, plus the coordinator). No money.
// POST -> add one: Managers, Admins and the coordinator.
export const GET = withErrorHandling(async (req: NextRequest) => {
  const denied = await guardOrCoordinator("VIEWER");
  if (denied) return denied;
  const from = req.nextUrl.searchParams.get("from");
  const to = req.nextUrl.searchParams.get("to");
  if (!isDay(from) || !isDay(to) || to < from) return NextResponse.json({ error: "from and to (YYYY-MM-DD) are required" }, { status: 400 });
  if (daysBetween(from, to) > 400) return NextResponse.json({ error: "At most 400 days at a time" }, { status: 400 });
  const { events, capped } = await listEvents(from, to, req.nextUrl.searchParams.get("cancelled") === "1");
  // CE-002: the body stays a plain list; a capped range says so in a header, and the page shows "showing the first N".
  return viewJson(events, capped ? { headers: { "x-events-capped": String(LIST_CAP) } } : undefined);
});

export const POST = withErrorHandling(async (req: NextRequest) => {
  const g = await guardEventEditor();
  if ("denied" in g) return g.denied;
  const body = await readJsonBody(req, "That's too much to save.");
  if ("denied" in body) return body.denied;
  const r = await createEvent(g.user, body.b);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json(r.value, { status: 201 });
});
