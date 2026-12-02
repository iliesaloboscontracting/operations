import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { draftGuard, failJson } from "@/lib/boardDraft/guard";
import { withdrawOp } from "@/lib/boardDraft/store";

// Board drafts: POST -> take a drafted change back (the row is kept, withdrawnAt set). The coordinator only.
export const POST = withErrorHandling(async (_req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  const g = await draftGuard("draft");
  if ("denied" in g) return g.denied;
  const { id } = await ctx.params;
  const r = await withdrawOp(g.user, id);
  if (!("ok" in r)) return failJson(r);
  return NextResponse.json(r);
});
