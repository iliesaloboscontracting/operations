import { NextRequest } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { guardPeople, reply } from "@/lib/people/access";
import { logView, personProfile, saveDetails } from "@/lib/people/store";
import { isOwner } from "@/lib/owner";

// GET /api/labour/:id -> everything we hold on a Labour-register person (Ilies, 8 Dec 2026), for Managers and Admins
// only (never the Building Agent login). PUT -> the address, emergency contact, start and induction dates.
type Ctx = { params: Promise<{ id: string }> };

export const GET = withErrorHandling(async (_req: NextRequest, { params }: Ctx) => {
  const g = await guardPeople();
  if ("denied" in g) return g.denied;
  const id = (await params).id;
  const p = await personProfile(id, { owner: isOwner(g.user.email) });
  if (!p) return reply({ error: "not found" }, 404);
  await logView(g.user, id, "PAGE");
  return reply(p);
});

export const PUT = withErrorHandling(async (req: NextRequest, { params }: Ctx) => {
  const g = await guardPeople();
  if ("denied" in g) return g.denied;
  const body = await req.json().catch(() => ({}));
  const out = await saveDetails(g.user, (await params).id, body && typeof body === "object" ? body : {});
  return "error" in out ? reply({ error: out.error }, out.status) : reply(out);
});
