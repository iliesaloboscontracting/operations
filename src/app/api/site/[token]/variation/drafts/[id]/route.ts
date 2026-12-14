import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { OFF_MESSAGE, variationsOn } from "@/lib/variations/rules";
import { resolveVariationLink } from "@/lib/variations/store";
import { openDraft, saveDraft } from "@/lib/variations/drafts";
import { draftBody, draftOutcome, tooFast } from "@/lib/variations/draftRoute";

// One variation docket draft (Ilies, 14 Dec 2026). Another person's draft is a 404 (lib/variations/draftAccess.ts).
// GET  -> { draft } with everything filled in, its job, and whether the job can still be switched.
// POST { version, formKey?, jobId, ...what's filled in } -> { draft: { id, version, savedAt } }; 409 { conflict } when it was changed
//      on another phone since this one loaded it, 409 { sent } when it's already a docket. Works on any later day.
const dead = () => NextResponse.json({ error: "This link isn't active. Ask the office for a new one." }, { status: 404 });
const off = () => NextResponse.json({ error: OFF_MESSAGE, off: true }, { status: 503 });
type Ctx = { params: Promise<{ token: string; id: string }> };

export const GET = withErrorHandling(async (_req: NextRequest, { params }: Ctx) => {
  if (!variationsOn()) return off();
  const { token, id } = await params;
  const link = await resolveVariationLink(token);
  if (!link) return dead();
  return tooFast("read", link.person.id) ?? draftOutcome(await openDraft(link, id));
});

export const POST = withErrorHandling(async (req: NextRequest, { params }: Ctx) => {
  if (!variationsOn()) return off();
  const { token, id } = await params;
  const link = await resolveVariationLink(token);
  if (!link) return dead();
  const slow = tooFast("change", link.person.id);
  if (slow) return slow;
  const read = await draftBody(req);
  return "denied" in read ? read.denied : draftOutcome(await saveDraft(link, id, read.b));
});
