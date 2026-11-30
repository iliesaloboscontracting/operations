import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, guardOrYard } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { yardView } from "@/lib/siteRequests";
import { mayAllocate } from "@/lib/yard/collect";
import { officeClose } from "@/lib/yard/collectStore";
import { findYardJob, reread } from "@/lib/yard/store";

// POST /api/yard/:id/office-close { reason } - YC-001 (Ilies approved 30 Nov 2026): "Close from the office" for a yard
// job stuck on the way to site (the collector never tapped Delivered). The owner only (mayAllocate, by email): every
// other login - other Admins, the Building Agent, directors, the coordinator, the yard - 403. Only from ON_THE_WAY,
// conditional on it (a second close, or the collector's Delivered landing first -> 409). Reason 2+ characters, no "$".
// DONE, outcome "Delivered (closed by office)", event DELIVERED_OFFICE; the supervisor who asked is told.
export const POST = withErrorHandling(async (req: NextRequest, { params: paramsP }: { params: Promise<{ id: string }> }) => {
  const params = await paramsP;
  const denied = await guardOrYard("MANAGER");
  if (denied) return denied;
  const user = (await getCurrentUser())!;
  if (!mayAllocate(user)) return NextResponse.json({ error: "Only Iliesa closes a collection from the office." }, { status: 403 });
  const r = await findYardJob(params.id);
  if (!r) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const body = await req.json().catch(() => ({}));
  const out = await officeClose(r, user.name, body?.reason);
  if ("error" in out) return NextResponse.json({ error: out.error }, { status: out.status });
  return NextResponse.json({ job: yardView((await reread(r.id))!) });
});
