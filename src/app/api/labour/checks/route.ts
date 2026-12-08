import { withErrorHandling } from "@/lib/apiHandler";
import { guardPeople, reply } from "@/lib/people/access";
import { waitingChecks } from "@/lib/people/store";

// GET /api/labour/checks -> who has ticket photos from their phone waiting to be checked (the Labour page's line).
export const GET = withErrorHandling(async () => {
  const g = await guardPeople();
  if ("denied" in g) return g.denied;
  return reply({ people: await waitingChecks() });
});
