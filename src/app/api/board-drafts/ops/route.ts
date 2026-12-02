import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { readJsonBody } from "@/lib/jsonBody";
import { draftGuard, failJson } from "@/lib/boardDraft/guard";
import { addOp } from "@/lib/boardDraft/store";

// Board drafts: POST { date, kind, ... } -> one drafted change, checked as the live board would check it and stored -
// never applied. The coordinator only.
export const POST = withErrorHandling(async (req: NextRequest) => {
  const g = await draftGuard("draft");
  if ("denied" in g) return g.denied;
  const body = await readJsonBody(req, "That's too much to save.");
  if ("denied" in body) return body.denied;
  const r = await addOp(g.user, body.b);
  if (!("ok" in r)) return failJson(r);
  return NextResponse.json(r, { status: 201 });
});
