import { NextRequest } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { guardPeople, reply } from "@/lib/people/access";
import { addPersonTicket } from "@/lib/people/store";

// POST /api/labour/:id/tickets { kind, label?, number?, issueDate?, expiryDate?, notes?, replacesId? } -> a new ticket.
export const POST = withErrorHandling(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const g = await guardPeople();
  if ("denied" in g) return g.denied;
  const body = await req.json().catch(() => ({}));
  const out = await addPersonTicket(g.user, (await params).id, body && typeof body === "object" ? body : {});
  return "error" in out ? reply({ error: out.error }, out.status) : reply(out);
});
