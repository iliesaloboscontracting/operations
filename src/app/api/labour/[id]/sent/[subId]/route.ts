import { NextRequest } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { fileReply, guardPeople, reply } from "@/lib/people/access";
import { decideSent, logView, sentPhoto } from "@/lib/people/store";

// A ticket photo the worker sent from their phone.
// GET -> the photo. POST { action: CONFIRM, ticketId } | { action: CONFIRM, newTicket } | { action: REJECT, reason }.
type Ctx = { params: Promise<{ id: string; subId: string }> };

export const GET = withErrorHandling(async (_req: NextRequest, { params }: Ctx) => {
  const g = await guardPeople();
  if ("denied" in g) return g.denied;
  const { id, subId } = await params;
  const f = await sentPhoto(id, subId);
  if (!f) return reply({ error: "not found" }, 404);
  await logView(g.user, id, "SENT", subId);
  return fileReply(f.bytes, f.mime, "ticket-photo");
});

export const POST = withErrorHandling(async (req: NextRequest, { params }: Ctx) => {
  const g = await guardPeople();
  if ("denied" in g) return g.denied;
  const { id, subId } = await params;
  const body = await req.json().catch(() => ({}));
  const out = await decideSent(g.user, id, subId, body && typeof body === "object" ? body : {});
  return "error" in out ? reply({ error: out.error }, out.status) : reply(out);
});
