import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { OFF_MESSAGE, variationsOn } from "@/lib/variations/rules";
import { resolveVariationLink } from "@/lib/variations/store";
import { discardDraft } from "@/lib/variations/drafts";
import { draftBody, draftOutcome, tooFast } from "@/lib/variations/draftRoute";

// "Discard draft" (Ilies, 14 Dec 2026): POST { version } -> { ok }. It comes off the phone's list; the row is kept forever.
// 409 when it was changed on another phone or is already sent; another person's draft 404.
const dead = () => NextResponse.json({ error: "This link isn't active. Ask the office for a new one." }, { status: 404 });
const off = () => NextResponse.json({ error: OFF_MESSAGE, off: true }, { status: 503 });

export const POST = withErrorHandling(async (req: NextRequest, { params }: { params: Promise<{ token: string; id: string }> }) => {
  if (!variationsOn()) return off();
  const { token, id } = await params;
  const link = await resolveVariationLink(token);
  if (!link) return dead();
  const slow = tooFast("change", link.person.id);
  if (slow) return slow;
  const read = await draftBody(req);
  return "denied" in read ? read.denied : draftOutcome(await discardDraft(link, id, read.b));
});
