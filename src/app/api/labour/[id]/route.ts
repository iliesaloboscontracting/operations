import { NextRequest } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { guardPeople, reply } from "@/lib/people/access";
import { personProfile, saveDetails } from "@/lib/people/store";

// GET /api/labour/:id -> everything we hold on a Labour-register person (Ilies, 8 Dec 2026), for Managers and Admins
// only (never the Building Agent login). PUT -> the address, emergency contact, start and induction dates.
type Ctx = { params: Promise<{ id: string }> };

export const GET = withErrorHandling(async (_req: NextRequest, { params }: Ctx) => {
  const g = await guardPeople();
  if ("denied" in g) return g.denied;
  const p = await personProfile((await params).id);
  return p ? reply(p) : reply({ error: "not found" }, 404);
});

export const PUT = withErrorHandling(async (req: NextRequest, { params }: Ctx) => {
  const g = await guardPeople();
  if ("denied" in g) return g.denied;
  const body = await req.json().catch(() => ({}));
  const out = await saveDetails(g.user, (await params).id, body && typeof body === "object" ? body : {});
  return "error" in out ? reply({ error: out.error }, out.status) : reply(out);
});
