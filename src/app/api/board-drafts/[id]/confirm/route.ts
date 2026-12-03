import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { readJsonBody } from "@/lib/jsonBody";
import { draftGuard, failJson } from "@/lib/boardDraft/guard";
import { confirm } from "@/lib/boardDraft/store";

// Board drafts: POST { seen: { status, updatedAt } } -> confirm: every change, in order, through the live board's own
// code; nothing is applied if any change clashes with the live board. The owner only (by email) - every other login 403.
// Conditional on the copy he saw: 409 if the draft changed since.
export const POST = withErrorHandling(async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  const g = await draftGuard("decide");
  if ("denied" in g) return g.denied;
  const body = await readJsonBody(req, "That's too much to save.");
  if ("denied" in body) return body.denied;
  const { id } = await ctx.params;
  const r = await confirm(g.user, id, (body.b.seen ?? {}) as { status?: unknown; updatedAt?: unknown });
  if (!("ok" in r)) return failJson(r);
  return NextResponse.json(r);
});
