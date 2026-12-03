import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { readJsonBody } from "@/lib/jsonBody";
import { draftGuard, failJson } from "@/lib/boardDraft/guard";
import { stopHere } from "@/lib/boardDraft/store";

// Board drafts (BD-001, 3 Dec 2026): POST { seen: { status, updatedAt } } -> "Stop here" on a draft whose confirm stopped
// part way (STOPPED): closed as PARTIAL - what's applied stays on the live board, the rest is not applied. The owner only
// (by email) - every other login 403. 409 if the draft changed since he looked or isn't STOPPED.
export const POST = withErrorHandling(async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  const g = await draftGuard("decide");
  if ("denied" in g) return g.denied;
  const body = await readJsonBody(req, "That's too much to save.");
  if ("denied" in body) return body.denied;
  const { id } = await ctx.params;
  const r = await stopHere(g.user, id, (body.b.seen ?? {}) as { status?: unknown; updatedAt?: unknown });
  if (!("ok" in r)) return failJson(r);
  return NextResponse.json(r);
});
