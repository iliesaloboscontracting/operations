import { NextRequest, NextResponse } from "next/server";
import { guardIncidentEditors } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { addRegulatorEvent } from "@/lib/siteDocs/incidents";
import { readJsonCapped } from "@/lib/siteDocs/jsonCapped";

// POST { kind: NOTIFIED | REFERENCE | SITE | INSPECTOR | WRITTEN_NOTICE, at?, text?, yes? } -> 201 { regulator } - one
// entry in a notifiable report's regulator-notification record (Ilies, 9 Dec 2026: the separate notifiable report "with
// the extra steps for the reporting side"). Append-only - a new entry of a kind becomes its current answer, the earlier
// ones stay as the history, each with who and when. A report that isn't notifiable 409. The owner, DIRECTOR and
// COORDINATOR logins (guardIncidentEditors). Nobody is contacted: this records what the office did. IL-006: the body is
// read 16 KB at most; basedOn (the current entry of that kind the page showed) -> 409 when it changed since.
export const POST = withErrorHandling(async (req: NextRequest, { params: paramsP }: { params: Promise<{ id: string }> }) => {
  const g = await guardIncidentEditors();
  if ("denied" in g) return g.denied;
  const r = await readJsonCapped(req.body); // IL-006: 16 KB at most
  if ("error" in r) return NextResponse.json({ error: r.error }, { status: r.status });
  const out = await addRegulatorEvent((await paramsP).id, g.user, r.b);
  if ("error" in out) return NextResponse.json({ error: out.error }, { status: out.status });
  return NextResponse.json(out, { status: 201, headers: { "Cache-Control": "no-store" } });
});
