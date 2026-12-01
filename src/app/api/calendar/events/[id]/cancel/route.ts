import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { cancelEvent } from "@/lib/calendarEvents/store";
import { guardEventEditor } from "@/lib/calendarEvents/guard";
import { readJsonBody } from "@/lib/jsonBody";

// POST -> cancel a calendar event (Managers, Admins and the coordinator), conditional on `expectedUpdatedAt`. A reason is
// needed. Nothing is deleted - the event and its history stay, and it can be restored.
export const POST = withErrorHandling(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const g = await guardEventEditor();
  if ("denied" in g) return g.denied;
  const body = await readJsonBody(req, "That's too much to save.");
  if ("denied" in body) return body.denied;
  const r = await cancelEvent(g.user, (await params).id, body.b);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json(r.value);
});
