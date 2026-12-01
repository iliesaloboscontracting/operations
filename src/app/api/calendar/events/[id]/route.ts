import { NextRequest, NextResponse } from "next/server";
import { guardOrCoordinator } from "@/lib/auth";
import { viewJson } from "@/lib/coordinatorView";
import { withErrorHandling } from "@/lib/apiHandler";
import { editEvent, getEvent } from "@/lib/calendarEvents/store";
import { guardEventEditor } from "@/lib/calendarEvents/guard";
import { readJsonBody } from "@/lib/jsonBody";

// GET   -> one event and its whole history (who added, changed, cancelled, restored it). Viewers and up + the coordinator.
// PATCH -> change it: Managers, Admins and the coordinator, conditional on `expectedUpdatedAt` (409 if it just changed).
export const GET = withErrorHandling(async (_req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const denied = await guardOrCoordinator("VIEWER");
  if (denied) return denied;
  const r = await getEvent((await params).id);
  if (!r) return NextResponse.json({ error: "That event isn't there any more." }, { status: 404 });
  return viewJson(r);
});

export const PATCH = withErrorHandling(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const g = await guardEventEditor();
  if ("denied" in g) return g.denied;
  const body = await readJsonBody(req, "That's too much to save.");
  if ("denied" in body) return body.denied;
  const r = await editEvent(g.user, (await params).id, body.b);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json(r.value);
});
