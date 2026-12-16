import { withErrorHandling } from "@/lib/apiHandler";
import { officeGate } from "@/lib/variations/officeDraftRoute";
import { officeView } from "@/lib/variations/officeDrafts";
import { draftOutcome } from "@/lib/variations/draftRoute";

// GET /api/variations/office/variation -> the office docket form's view (Ilies, 16 Dec 2026): every job of today and the last
// 30 days (whoever was allocated), who it's prepared by, photos, limits. The owner and the COORDINATOR only; switched off ->
// 503. Never cached, money-guarded.
export const GET = withErrorHandling(async () => {
  const g = await officeGate("read");
  if ("denied" in g) return g.denied;
  return draftOutcome(await officeView(g.user));
});
