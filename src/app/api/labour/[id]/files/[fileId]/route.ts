import { NextRequest } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { fileReply, guardPeople, reply } from "@/lib/people/access";
import { logView, personFile, removePersonFile } from "@/lib/people/store";

// GET  /api/labour/:id/files/:fileId -> a photo / PDF on one of the person's tickets (shown in the browser, not cached).
// POST { action: "REMOVE" } -> hidden from the ticket; the file and its row are kept (nothing deleted).
type Ctx = { params: Promise<{ id: string; fileId: string }> };

export const GET = withErrorHandling(async (_req: NextRequest, { params }: Ctx) => {
  const g = await guardPeople();
  if ("denied" in g) return g.denied;
  const { id, fileId } = await params;
  const f = await personFile(id, fileId);
  if (!f) return reply({ error: "not found" }, 404);
  await logView(g.user, id, "FILE", fileId);
  return fileReply(f.bytes, f.mime, f.name);
});

export const POST = withErrorHandling(async (req: NextRequest, { params }: Ctx) => {
  const g = await guardPeople();
  if ("denied" in g) return g.denied;
  const body = await req.json().catch(() => ({}));
  if (String(body?.action ?? "").toUpperCase() !== "REMOVE") return reply({ error: "Unknown action." }, 400);
  const { id, fileId } = await params;
  const out = await removePersonFile(g.user, id, fileId);
  return "error" in out ? reply({ error: out.error }, out.status) : reply(out);
});
