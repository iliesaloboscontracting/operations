import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { linkSafe, OFF_MESSAGE, variationsOn } from "@/lib/variations/rules";
import { linkView, resolveVariationLink, sendDocket } from "@/lib/variations/store";
import { keepFromOldPage } from "@/lib/variations/drafts";
import { DRAFT_LIMITS } from "@/lib/variations/draftRules";
import { cappedBody, oldPageTooBig, tooFast } from "@/lib/variations/draftRoute";

// Variation / day docket from a phone (Ilies approved 25 Nov 2026) - a SUPERVISOR link, or a HANDOVER link on its own
// job (resolveVariationLink; DRIVER, POSTER, OFFICE, the yard's shared link, a switched-off or made-up link -> 404).
// GET  -> the jobs this link can do a docket for now (project details filled in), who signs for Lobos, the person's
//         drafts (first page), its own sent dockets (today and the last 7 days, read-only), whether photos can go.
// POST { jobId, ticks[], otherText?, tasks[], items[], note?, photoIds[], customerName, customerPosition?,
//        customerSignature, signedMark, lobosPosition?, lobosSignature, replaces?, draftId?, draftVersion? } -> 201 { docket } with
//        its number
//        (V-0001...). draftId: a saved draft being finished (./drafts) - on its own job whatever the day; 409 { conflict } if
//        it was changed on another phone, 409 { sent: "V-0012" } if it's already a docket.
//        signedMark: the phone's mark of what the client signed (lib/variations/signedMark.ts) - not the words sent -> 409
//        { resign }, nothing saved; no mark at all (an old open page) -> 409, its words saved as a draft.
// A sent docket can't be changed: there is no PATCH / PUT / DELETE. Never a price: every reply passes the money guard.
// VARIATION_DOCKETS=off -> 503 with plain words.
const dead = () => NextResponse.json({ error: "This link isn't active. Ask the office for a new one." }, { status: 404 });
const off = () => NextResponse.json({ error: OFF_MESSAGE, off: true }, { status: 503 });
const safe = (x: unknown, status = 200) =>
  linkSafe(x) ? NextResponse.json(x, { status, headers: { "Cache-Control": "no-store" } }) : NextResponse.json({ error: "Something went wrong - call the office." }, { status: 500 });

export const GET = withErrorHandling(async (_req: NextRequest, { params: paramsP }: { params: Promise<{ token: string }> }) => {
  if (!variationsOn()) return off();
  const link = await resolveVariationLink((await paramsP).token);
  if (!link) return dead();
  return tooFast("read", link.person.id) ?? safe(await linkView(link)); // VDR-009: the drafts routes' own limit
});

export const POST = withErrorHandling(async (req: NextRequest, { params: paramsP }: { params: Promise<{ token: string }> }) => {
  if (!variationsOn()) return off();
  const link = await resolveVariationLink((await paramsP).token);
  if (!link) return dead();
  const read = await cappedBody(req, DRAFT_LIMITS.sendBytes, "This docket is too big to send - try again, or call the office.");
  if ("denied" in read) return read.denied;
  // No mark of what the client signed: a page from before 14 Dec 2026. Its words are kept as a draft, then it's told to reload.
  // (Once no phone can still have such a page open, this branch and keepFromOldPage can go: a Send with no mark is then a 409.)
  const old = typeof read.b.signedMark !== "string";
  const slow = old ? tooFast("change", link.person.id) ?? oldPageTooBig(read.b) : null;
  if (slow) return slow;
  const out = old ? await keepFromOldPage(link, read.b) : await sendDocket(link, read.b);
  if ("error" in out) { const { status, ...rest } = out; return safe(rest, status); }
  return safe(out, 201);
});
