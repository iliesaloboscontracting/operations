import { NextRequest } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { guardPeople, reply } from "@/lib/people/access";
import { actOnPersonTicket } from "@/lib/people/store";

// POST /api/labour/:id/tickets/:ticketId { action: EDIT (fields) | ARCHIVE { reason } | RESTORE } - the person's own ticket only.
export const POST = withErrorHandling(async (req: NextRequest, { params }: { params: Promise<{ id: string; ticketId: string }> }) => {
  const g = await guardPeople();
  if ("denied" in g) return g.denied;
  const { id, ticketId } = await params;
  const body = await req.json().catch(() => ({}));
  const out = await actOnPersonTicket(g.user, id, ticketId, body && typeof body === "object" ? body : {});
  return "error" in out ? reply({ error: out.error }, out.status) : reply(out);
});
