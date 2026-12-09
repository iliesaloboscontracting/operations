import { NextRequest, NextResponse } from "next/server";
import { guardIncidentEditors } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { reclassify } from "@/lib/siteDocs/incidents";
import { readJsonCapped } from "@/lib/siteDocs/jsonCapped";
import { reclassOn } from "@/lib/siteDocs/rules";

// POST { s36, s37, treatment?, reason, basedOn } -> 201 { classEventId, kind } - IL-001 (Ilies approved 9 Dec 2026: "all
// three reclassify"): change a report's class after Send. Append-only (IncidentClassEvent) - the newest decides the
// class everywhere; the values sent stay on the report and are shown. basedOn = the newest class change the page
// showed (or null) - another change since -> 409. The owner, DIRECTOR and COORDINATOR logins (guardIncidentEditors) -
// never the Building Agent, a Manager or another Admin. Kill switch INCIDENT_RECLASS=off -> 503. Body 16 KB at most.
// IL-010(b): once SafeWork has been told (a NOTIFIED entry), changing it to not notifiable is the owner's or a DIRECTOR's
// only - the coordinator gets 403 "Only Ilies or a director can change this - SafeWork has been told."
export const POST = withErrorHandling(async (req: NextRequest, { params: paramsP }: { params: Promise<{ id: string }> }) => {
  const g = await guardIncidentEditors();
  if ("denied" in g) return g.denied;
  if (!reclassOn()) return NextResponse.json({ error: "Changing the class is switched off for now." }, { status: 503 });
  const r = await readJsonCapped(req.body);
  if ("error" in r) return NextResponse.json({ error: r.error }, { status: r.status });
  const out = await reclassify((await paramsP).id, g.user, r.b);
  if ("error" in out) return NextResponse.json({ error: out.error }, { status: out.status });
  return NextResponse.json(out, { status: 201, headers: { "Cache-Control": "no-store" } });
});
