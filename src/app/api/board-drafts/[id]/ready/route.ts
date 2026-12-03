import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { draftGuard, failJson } from "@/lib/boardDraft/guard";
import { markReady } from "@/lib/boardDraft/store";

// Board drafts: POST -> "Ready for Ilies" (pushes the owner, amount-free). The coordinator only.
export const POST = withErrorHandling(async (_req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  const g = await draftGuard("draft");
  if ("denied" in g) return g.denied;
  const { id } = await ctx.params;
  const r = await markReady(g.user, id);
  if (!("ok" in r)) return failJson(r);
  return NextResponse.json(r);
});
