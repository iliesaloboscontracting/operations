import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, guardOrYard } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { yardView } from "@/lib/siteRequests";
import { mayAllocate } from "@/lib/yard/collect";
import { allocate, unallocate } from "@/lib/yard/collectStore";
import { findYardJob, reread } from "@/lib/yard/store";

// Yard collections (Ilies, 30 Nov 2026: "approve the collection plan") - who brings a READY yard job to site.
//   PUT    /api/yard/:id/collector { collectorId, kind: "SUPERVISOR" | "DRIVER" } - allocate, or change who
//   DELETE /api/yard/:id/collector                                             - take it off (back to self-collect)
// The owner only (lib/yard/collect.ts mayAllocate, by email): every other login - other Admins included, the Building
// Agent never - gets 403 (they see the allocation on /yard and Requests). Only while READY and not yet collected; every
// change is a SiteRequestEvent (ALLOCATED / UNALLOCATED), conditional on the status read (409 if it moved).
async function owner(): Promise<{ denied: NextResponse } | { user: { name: string } }> {
  const denied = await guardOrYard("MANAGER");
  if (denied) return { denied };
  const user = (await getCurrentUser())!;
  if (!mayAllocate(user)) return { denied: NextResponse.json({ error: "Only Iliesa allocates collections." }, { status: 403 }) };
  return { user };
}

export const PUT = withErrorHandling(async (req: NextRequest, { params: paramsP }: { params: Promise<{ id: string }> }) => {
  const params = await paramsP;
  const o = await owner();
  if ("denied" in o) return o.denied;
  const r = await findYardJob(params.id);
  if (!r) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const body = await req.json().catch(() => ({}));
  const out = await allocate(r, { collectorId: body?.collectorId, kind: body?.kind }, o.user.name);
  if ("error" in out) return NextResponse.json({ error: out.error }, { status: out.status });
  return NextResponse.json({ job: yardView((await reread(r.id))!) });
});

export const DELETE = withErrorHandling(async (_req: NextRequest, { params: paramsP }: { params: Promise<{ id: string }> }) => {
  const params = await paramsP;
  const o = await owner();
  if ("denied" in o) return o.denied;
  const r = await findYardJob(params.id);
  if (!r) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const out = await unallocate(r, o.user.name);
  if ("error" in out) return NextResponse.json({ error: out.error }, { status: out.status });
  return NextResponse.json({ job: yardView((await reread(r.id))!) });
});
