import { withErrorHandling } from "@/lib/apiHandler";
import { guardPeople, reply } from "@/lib/people/access";
import { crewIds, waitingChecks } from "@/lib/people/store";

// GET /api/labour/checks -> who has ticket photos from their phone waiting to be checked (the Labour page's line), and
// which register people are crew (their names link to the person page - PP2-002 "crew only").
export const GET = withErrorHandling(async () => {
  const g = await guardPeople();
  if ("denied" in g) return g.denied;
  const [people, crew] = await Promise.all([waitingChecks(), crewIds()]);
  return reply({ people, crew });
});
