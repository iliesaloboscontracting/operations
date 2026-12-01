import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { readJsonBody } from "@/lib/jsonBody";
import { BUILDING_AGENT_EMAIL } from "@/lib/session";
import { AGENT_REFUSED, OFF_MESSAGE, handoverOn, mayDecide, mayReadHandover } from "@/lib/handover/rules";
import { decideHandover, folderHistory } from "@/lib/handover/store";

// GET  -> one hand-over folder's history (seen, set up, linked, dismissed, reopened). Managers, Admins, the coordinator.
// POST -> decide it: { action: SET_UP | LINK (projectId) | DISMISS (reason) | REOPEN, expectedStatus } - Managers and
//         Admins only, never the Building Agent login (HO-002). Conditional on the status the person saw (409 if someone
//         else just decided it). Nothing is ever created or changed in a project here - "Set up project" saves the
//         normal project form first.
export const GET = withErrorHandling(async (_req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  if (!mayReadHandover(user.role)) return NextResponse.json({ error: "You don't have permission to do that" }, { status: 403 });
  return NextResponse.json(await folderHistory((await params).id));
});

export const POST = withErrorHandling(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  if (!mayDecide(user, BUILDING_AGENT_EMAIL)) {
    const agent = (user.role === "MANAGER" || user.role === "ADMIN");
    return NextResponse.json({ error: agent ? AGENT_REFUSED : "Only Managers and Admins decide what a hand-over folder is." }, { status: 403 });
  }
  if (!handoverOn()) return NextResponse.json({ error: OFF_MESSAGE }, { status: 503 });
  const body = await readJsonBody(req, "That's too much to save.");
  if ("denied" in body) return body.denied;
  const r = await decideHandover(user, (await params).id, body.b);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true });
});
