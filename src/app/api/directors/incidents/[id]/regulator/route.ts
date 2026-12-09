import { NextRequest, NextResponse } from "next/server";
import { guardIncidentEditors } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { addRegulatorEvent } from "@/lib/siteDocs/incidents";

// POST { kind: NOTIFIED | REFERENCE | SITE | INSPECTOR | WRITTEN_NOTICE, at?, text?, yes? } -> 201 { regulator } - one
// entry in a notifiable report's regulator-notification record (Ilies, 9 Dec 2026: the separate notifiable report "with
// the extra steps for the reporting side"). Append-only - a new entry of a kind becomes its current answer, the earlier
// ones stay as the history, each with who and when. A report that isn't notifiable 409. The owner, DIRECTOR and
// COORDINATOR logins (guardIncidentEditors). Nobody is contacted: this records what the office did.
export const POST = withErrorHandling(async (req: NextRequest, { params: paramsP }: { params: Promise<{ id: string }> }) => {
  const g = await guardIncidentEditors();
  if ("denied" in g) return g.denied;
  const raw = await req.json().catch(() => ({}));
  const body = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out = await addRegulatorEvent((await paramsP).id, g.user, body);
  if ("error" in out) return NextResponse.json({ error: out.error }, { status: out.status });
  return NextResponse.json(out, { status: 201, headers: { "Cache-Control": "no-store" } });
});
