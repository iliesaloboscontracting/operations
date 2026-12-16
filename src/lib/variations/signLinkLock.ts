// "Send to client to sign" (Ilies, 16 Dec 2026) - the database READS the drafts need: is a draft with the client right now
// (the lock: no save, discard or ordinary Send until the link is cancelled, runs out, or the client answers), and each
// draft's latest link for the supervisor's list and the office's unsigned drafts. Nothing here writes; the links
// themselves are signLinks.ts.
import { prisma } from "../prisma";
import type { Tx } from "../history/store";
import { isLive, itemState, requestState, signLinksOn, type SignLinkStateDTO } from "./signLinkRules";

// The open item of a live link this draft is on, or null. VSL-003 (Ilies approved 16 Dec 2026): with the links switched off
// (VARIATION_SIGN_LINKS=off or VARIATION_DOCKETS=off) nothing is locked - the client can't sign then anyway, and once the
// switch is back on a sign on the old link is refused (409) if the draft was saved in the meantime (its version moved on).
export async function liveItemFor(draftId: string, now = new Date(), db: Tx = prisma): Promise<{ id: string; requestId: string } | null> {
  if (!signLinksOn()) return null;
  return db.variationSignRequestItem.findFirst({
    where: { draftId, signedAt: null, declinedAt: null, request: { cancelledAt: null, closedAt: null, expiresAt: { gt: now } } },
    select: { id: true, requestId: true },
  });
}

// Each draft's latest link (none = not in the map). A signed one is left out - that draft is a docket.
export async function signLinkStates(draftIds: string[], now = new Date()): Promise<Map<string, SignLinkStateDTO>> {
  const out = new Map<string, SignLinkStateDTO>();
  if (!draftIds.length) return out;
  const rows = await prisma.variationSignRequestItem.findMany({
    where: { draftId: { in: draftIds } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: {
      draftId: true, signedAt: true, declinedAt: true, declineReason: true,
      request: { select: { id: true, createdAt: true, createdByName: true, createdKind: true, expiresAt: true, closedAt: true, cancelledAt: true, cancelReason: true } },
    },
  });
  const on = signLinksOn();
  const seen = new Set<string>();
  for (const r of rows) {
    if (seen.has(r.draftId) || itemState(r) === "SIGNED") continue;
    seen.add(r.draftId);
    const q = r.request;
    const base = { requestId: q.id, sentAt: q.createdAt.toISOString(), sentBy: q.createdByName, fromOffice: q.createdKind === "OFFICE", expiresAt: q.expiresAt.toISOString() };
    if (isLive(r, q, now)) { if (on) out.set(r.draftId, { ...base, state: "WITH_CLIENT", reason: null, at: null }); } // VSL-003: off = not shown as locked
    else if (r.declinedAt) out.set(r.draftId, { ...base, state: "DECLINED", reason: r.declineReason, at: r.declinedAt.toISOString() });
    else if (requestState(q, now) === "CANCELLED") out.set(r.draftId, { ...base, state: "CANCELLED", reason: q.cancelReason, at: q.cancelledAt!.toISOString() });
    else if (requestState(q, now) === "EXPIRED") out.set(r.draftId, { ...base, state: "EXPIRED", reason: null, at: q.expiresAt.toISOString() });
  }
  return out;
}
