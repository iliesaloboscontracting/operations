import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { OFF_MESSAGE, variationsOn } from "@/lib/variations/rules";
import { resolveVariationLink } from "@/lib/variations/store";
import { draftList } from "@/lib/variations/draftAccess";
import { startDraft } from "@/lib/variations/drafts";
import { draftBody, draftOutcome, draftReply, tooFast } from "@/lib/variations/draftRoute";

// Variation docket drafts (Ilies, 14 Dec 2026: "allow unlimited amount of drafts") - the same links as the docket
// (resolveVariationLink; DRIVER, POSTER, OFFICE, the yard's, a switched-off or made-up link -> 404).
// GET  ?before=<next>  -> { rows, total, next }: this person's open drafts, newest saved first, 20 at a time.
// POST { jobId, formKey?, ...what's filled in } -> 201 { draft: { id, version, savedAt } }. Only the job is needed, and
//      it must be one the link may start a docket for now. A signature in the body is never kept.
// VARIATION_DOCKETS=off -> 503 (the drafts stay). Sending a draft is POST /variation with draftId + draftVersion.
const dead = () => NextResponse.json({ error: "This link isn't active. Ask the office for a new one." }, { status: 404 });
const off = () => NextResponse.json({ error: OFF_MESSAGE, off: true }, { status: 503 });
type Ctx = { params: Promise<{ token: string }> };

export const GET = withErrorHandling(async (req: NextRequest, { params }: Ctx) => {
  if (!variationsOn()) return off();
  const link = await resolveVariationLink((await params).token);
  if (!link) return dead();
  return tooFast("read", link.person.id) ?? draftReply(await draftList(link, new URL(req.url).searchParams.get("before")));
});

export const POST = withErrorHandling(async (req: NextRequest, { params }: Ctx) => {
  if (!variationsOn()) return off();
  const link = await resolveVariationLink((await params).token);
  if (!link) return dead();
  const slow = tooFast("change", link.person.id);
  if (slow) return slow;
  const read = await draftBody(req);
  return "denied" in read ? read.denied : draftOutcome(await startDraft(link, read.b), 201);
});
