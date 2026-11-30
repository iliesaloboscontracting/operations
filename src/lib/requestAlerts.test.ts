// YC-002 (Ilies approved 30 Nov 2026): an office to-do alert (ASSIGNEE_LINKS - actions / queries handed to a person with
// a link) never reaches that person's DRIVER link - a driver's link only ever gets yard collection alerts. `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Prisma, SiteRequest } from "@prisma/client";
import { assigneeLinkWhere, pushRouted } from "./requestAlerts";

// A stand-in link table, filtered by the where the alert asks with: resourceId, and kind { not } / kind.
type FakeLink = { id: string; resourceId: string; kind: string };
const LINKS: FakeLink[] = [
  { id: "sup", resourceId: "res-alex", kind: "SUPERVISOR" },
  { id: "off", resourceId: "res-alex", kind: "OFFICE" },
  { id: "drv", resourceId: "res-alex", kind: "DRIVER" },
  { id: "other", resourceId: "res-tom", kind: "SUPERVISOR" },
];
function matches(l: FakeLink, w: Prisma.SiteLinkWhereInput): boolean {
  if (Array.isArray(w.AND)) return w.AND.every((x) => matches(l, x));
  if (w.AND && !Array.isArray(w.AND)) return matches(l, w.AND);
  if (typeof w.resourceId === "string" && l.resourceId !== w.resourceId) return false;
  const k = w.kind as { not?: string; in?: string[] } | string | undefined;
  if (typeof k === "string" && l.kind !== k) return false;
  if (k && typeof k === "object" && k.not && l.kind === k.not) return false;
  if (k && typeof k === "object" && k.in && !k.in.includes(l.kind)) return false;
  return true; // revokedAt / expiresAt / person checks: every fake link is live
}

test("YC-002: an assignee's to-do alert goes to their links except a DRIVER link", async () => {
  const pushed: string[][] = [];
  const sink = {
    findLinks: async (where: Prisma.SiteLinkWhereInput) => LINKS.filter((l) => matches(l, where)).map((l) => ({ id: l.id })),
    pushLinks: async (ids: string[]) => { pushed.push(ids); },
    pushUsers: async () => { throw new Error("not this route"); },
  };
  const r = { kind: "ACTION", status: "TODO", audience: "OPERATIONAL", assigneeUserId: null, assigneeId: "res-alex", number: 4, siteLabel: "Myers", summary: "x" } as unknown as SiteRequest;
  await pushRouted(r, "NEW", { title: "t", body: "b", url: "/" }, "normal", sink);
  assert.deepEqual(pushed, [["sup", "off"]], "never the DRIVER link");
  assert.deepEqual(JSON.parse(JSON.stringify(assigneeLinkWhere("res-alex"))).AND[1], { resourceId: "res-alex", kind: { not: "DRIVER" } });
});
