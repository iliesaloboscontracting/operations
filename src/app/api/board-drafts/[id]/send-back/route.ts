import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { readJsonBody } from "@/lib/jsonBody";
import { draftGuard, failJson } from "@/lib/boardDraft/guard";
import { sendBack } from "@/lib/boardDraft/store";

// Board drafts: POST { seen: { status, updatedAt }, note } -> send back to the coordinator with a note (the draft stays
// open for him to change and mark ready again). The owner only (by email). 409 if the draft changed since he looked.
export const POST = withErrorHandling(async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  const g = await draftGuard("decide");
  if ("denied" in g) return g.denied;
  const body = await readJsonBody(req, "That's too much to save.");
  if ("denied" in body) return body.denied;
  const { id } = await ctx.params;
  const r = await sendBack(g.user, id, (body.b.seen ?? {}) as { status?: unknown; updatedAt?: unknown }, body.b.note);
  if (!("ok" in r)) return failJson(r);
  return NextResponse.json(r);
});
