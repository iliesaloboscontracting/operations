import { NextRequest } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { readJsonBody } from "@/lib/jsonBody";
import { siteDocsOn } from "@/lib/siteDocs/rules";
import { resolveSiteDocsLink } from "@/lib/siteDocs/store";
import { sendIncident } from "@/lib/siteDocs/incidents";
import { dead, off, safe } from "@/lib/siteDocs/replies";

// POST an incident report { jobId, type, treatment, bodyPart, occurredAt (YYYY-MM-DDTHH:MM Sydney), location,
// people: [attendanceId], others?, injured: ["P:<attendanceId>" | "O:<line>"], whatHappened, immediateAction,
// witnesses?, s36: [..] | ["NONE"], s37: [..] | ["NONE"], shockSource? (needed when Electric shock is ticked),
// promptShown, safeworkCalled? ("Management told?" TOLD | NOT_TOLD, notifiable only), photoIds: [], signature }
// -> 201 { incident: { number, day, type, sentAt } } - and that is ALL the link ever gets back about it. Classed by the
// law (lib/siteDocs/incidentLaw.ts); a form without s36 / s37 (an old page) gets "This form was updated - reload ...".
// Phone alert: a minor report - the owner's phones, "Incident report INC-0004 sent - <project> (<supervisor>)"; a
// NOTIFIABLE one - the owner, the directors and the coordinator, "Notifiable incident INC-0004 - <site> - serious injury
// or illness / dangerous incident (...). Open the report."; a death never says "death" (Ilies, 9 Dec 2026: "serious
// incident") - "Serious incident INC-0004 - <site>. Open the report." to all of them; if the site can't be sent,
// "Notifiable incident INC-0004. Open the report." No health detail in any of them. Immutable: no GET of a report on a
// link, no PATCH / PUT / DELETE.
export const POST = withErrorHandling(async (req: NextRequest, { params: paramsP }: { params: Promise<{ token: string }> }) => {
  if (!siteDocsOn()) return off();
  const link = await resolveSiteDocsLink((await paramsP).token);
  if (!link) return dead();
  const read = await readJsonBody(req, "That report is too big to send - call the office.");
  if ("denied" in read) return read.denied;
  const out = await sendIncident(link, read.b);
  if ("error" in out) return safe({ error: out.error }, out.status);
  return safe(out, 201);
});