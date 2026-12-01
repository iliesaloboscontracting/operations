import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { restoreEvent } from "@/lib/calendarEvents/store";
import { guardEventEditor } from "@/lib/calendarEvents/guard";
import { readJsonBody } from "@/lib/jsonBody";

// POST -> restore a calendar event (Managers, Admins and the coordinator), conditional on `expectedUpdatedAt`. Its
// cancel reason stays in the history.
export const POST = withErrorHandling(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const g = await guardEventEditor();
  if ("denied" in g) return g.denied;
  const body = await readJsonBody(req, "That's too much to save.");
  if ("denied" in body) return body.denied;
  const r = await restoreEvent(g.user, (await params).id, body.b);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json(r.value);
});
