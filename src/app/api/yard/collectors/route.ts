import { NextResponse } from "next/server";
import { getCurrentUser, guardOrYard } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { mayAllocate } from "@/lib/yard/collect";
import { collectorOptions } from "@/lib/yard/collectStore";

// GET /api/yard/collectors - who a ready yard job can be allocated to (yard collections, Ilies 30 Nov 2026): everyone
// holding a live SUPERVISOR or DRIVER link, by name with the link kind ("driver" / "supervisor") - never a link or its
// token. The owner only: every other login (other Admins, Managers, the Building Agent, the coordinator, the yard) 403.
export const GET = withErrorHandling(async () => {
  const denied = await guardOrYard("MANAGER");
  if (denied) return denied;
  const user = (await getCurrentUser())!;
  if (!mayAllocate(user)) return NextResponse.json({ error: "Only Iliesa allocates collections." }, { status: 403 });
  return NextResponse.json({ collectors: await collectorOptions() });
});
