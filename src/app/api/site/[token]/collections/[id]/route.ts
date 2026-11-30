import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { resolveCollectorLink } from "@/lib/siteLinks";
import { collectionView } from "@/lib/siteRequests";
import { COLLECT_ACTIONS, linkSafe, type CollectAction } from "@/lib/yard/collect";
import { collectorAct, findCollection, rereadWithEvents } from "@/lib/yard/collectStore";

// PATCH /api/site/:token/collections/:id - the allocated person, from their own link (yard collections, 30 Nov 2026):
//   { action: "COLLECTED", photo? }          - picked up from the yard (time recorded; photo optional) -> on the way
//   { action: "DELIVERED", photo, note? }    - on site: photo required, note optional (200 characters, no "$")
// Only a link of the person it's allocated to (anyone else: 404). Delivered only after Collected. Each move is
// conditional on the status and the person read (two taps, or the owner changing who, can't both win - 409).
const safe = (x: unknown, status = 200) =>
  linkSafe(x) ? NextResponse.json(x, { status }) : NextResponse.json({ error: "Something went wrong - call the office." }, { status: 500 });

export const PATCH = withErrorHandling(async (req: NextRequest, { params: paramsP }: { params: Promise<{ token: string; id: string }> }) => {
  const params = await paramsP;
  const link = await resolveCollectorLink(params.token);
  if (!link) return NextResponse.json({ error: "This link isn't active. Ask the office for a new one." }, { status: 404 });
  const r = await findCollection(params.id, link.person.id);
  if (!r) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const body = await req.json().catch(() => ({}));
  if (!COLLECT_ACTIONS.includes(body?.action)) return NextResponse.json({ error: "Collected or delivered?" }, { status: 400 });
  const out = await collectorAct(r, link.person, body.action as CollectAction, { photo: body.photo, note: body.note });
  if ("error" in out) return safe({ error: out.error }, out.status);
  return safe({ collection: collectionView((await rereadWithEvents(r.id))!) });
});
