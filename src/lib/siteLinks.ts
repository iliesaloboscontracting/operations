// Supervisors' private links to the Site photos page. The secret in the link
// is the only thing that lets someone use it, so only its sha256 is stored;
// a lost link is switched off and replaced, never looked up and resent.
import { createHash, randomBytes } from "crypto";
import { prisma } from "./prisma";

export const newLinkSecret = () => randomBytes(24).toString("base64url");
export const hashSecret = (secret: string) => createHash("sha256").update(secret).digest("hex");

// Most tool photos one link can send in 24 hours - a cap on what a leaked link could do before it's switched off.
// 17 Nov 2026, Ilies: "should be able to continuely scan" - Jonetani hit 80 registering yard tools (2 photos a tool),
// so raised - Ilies set 160 (about 80 tools a day).
export const DAILY_PHOTO_LIMIT = 160;

export type ResolvedLink = {
  id: string;
  kind: "SUPERVISOR" | "OFFICE" | "HANDOVER";
  jobId: string | null; // HANDOVER: the one job it runs sign-in for
  person: { id: string | null; name: string }; // shared links: id null, name = label
  shared: boolean;
  // SUPERVISOR: the toolboxes they're in charge of. OFFICE: every active
  // toolbox (an office/yard person can put a tool into any of them, or the yard).
  toolboxes: { id: string; name: string }[];
};

// The live link for a secret: not switched off, and a hand-over link not past
// its day. (Poster links are resolved separately - lib/signin.ts.) Since site
// sign-in (19 Oct 2026) a supervisor's link works without a toolbox - the
// tool buttons just don't show.
export async function resolveLink(secret: unknown): Promise<ResolvedLink | null> {
  if (typeof secret !== "string" || !/^[A-Za-z0-9_-]{20,64}$/.test(secret)) return null;
  const link = await prisma.siteLink.findUnique({
    where: { tokenHash: hashSecret(secret) },
    select: {
      id: true,
      kind: true,
      revokedAt: true,
      label: true,
      jobId: true,
      expiresAt: true,
      resource: {
        select: { id: true, name: true, active: true, toolboxes: { where: { active: true }, select: { id: true, name: true }, orderBy: { name: "asc" } } },
      },
    },
  });
  if (!link || link.revokedAt) return null;
  if (link.kind !== "OFFICE" && link.kind !== "SUPERVISOR" && link.kind !== "HANDOVER") return null;
  const kind = link.kind;
  if (kind === "HANDOVER" && (!link.expiresAt || link.expiresAt < new Date() || !link.jobId)) return null;
  // A shared link (no person) can only be an office/yard link.
  if (kind !== "OFFICE" && !link.resource) return null;
  // Someone archived (no longer with us) - their links stop working too (25 Oct 2026).
  if (link.resource && !link.resource.active) return null;
  const toolboxes =
    kind === "OFFICE"
      ? await prisma.toolbox.findMany({ where: { active: true }, select: { id: true, name: true }, orderBy: { name: "asc" } })
      : kind === "HANDOVER"
        ? []
        : link.resource!.toolboxes;
  await prisma.siteLink.update({ where: { id: link.id }, data: { lastUsedAt: new Date() } });
  const person = link.resource ? { id: link.resource.id, name: link.resource.name } : { id: null, name: link.label ?? "Shared link" };
  return { id: link.id, kind, jobId: link.jobId, person, shared: !link.resource, toolboxes };
}

// Receipts (26 Oct 2026): a supervisor's link, or a DRIVER link - a person's
// link that can only send receipts. resolveLink above never accepts DRIVER,
// so a driver's link reaches none of the other site routes.
export type ReceiptLink = { id: string; kind: "SUPERVISOR" | "DRIVER"; person: { id: string; name: string } };
export async function resolveReceiptLink(secret: unknown): Promise<ReceiptLink | null> {
  if (typeof secret !== "string" || !/^[A-Za-z0-9_-]{20,64}$/.test(secret)) return null;
  const link = await prisma.siteLink.findUnique({
    where: { tokenHash: hashSecret(secret) },
    select: { id: true, kind: true, revokedAt: true, resource: { select: { id: true, name: true, active: true } } },
  });
  if (!link || link.revokedAt || (link.kind !== "SUPERVISOR" && link.kind !== "DRIVER")) return null;
  if (!link.resource || !link.resource.active) return null;
  await prisma.siteLink.update({ where: { id: link.id }, data: { lastUsedAt: new Date() } });
  return { id: link.id, kind: link.kind, person: { id: link.resource.id, name: link.resource.name } };
}

// Bins (23 Nov 2026, Ilies): delivered / picked up with a photo, from a supervisor's link or a DRIVER link - the same
// two kinds as receipts (HANDOVER, OFFICE and POSTER links never). Its own resolver so the bins routes say exactly
// who they let in; resolveLink above still never accepts DRIVER, so a driver's link gains receipts + bins only.
export type BinLink = { id: string; kind: "SUPERVISOR" | "DRIVER"; person: { id: string; name: string } };
export async function resolveBinLink(secret: unknown): Promise<BinLink | null> {
  if (typeof secret !== "string" || !/^[A-Za-z0-9_-]{20,64}$/.test(secret)) return null;
  const link = await prisma.siteLink.findUnique({
    where: { tokenHash: hashSecret(secret) },
    select: { id: true, kind: true, revokedAt: true, resource: { select: { id: true, name: true, active: true } } },
  });
  if (!link || link.revokedAt || (link.kind !== "SUPERVISOR" && link.kind !== "DRIVER")) return null;
  if (!link.resource || !link.resource.active) return null;
  await prisma.siteLink.update({ where: { id: link.id }, data: { lastUsedAt: new Date() } });
  return { id: link.id, kind: link.kind, person: { id: link.resource.id, name: link.resource.name } };
}

// Yard collections (Ilies, 30 Nov 2026): "Collections for you" - the owner allocates a ready yard job to a person
// holding a live supervisor's or DRIVER link; either kind of their links may then mark it collected / delivered. The
// same two kinds as receipts and bins (HANDOVER, OFFICE and POSTER links never). resolveLink still never accepts DRIVER.
export type CollectorLink = { id: string; kind: "SUPERVISOR" | "DRIVER"; person: { id: string; name: string } };
export async function resolveCollectorLink(secret: unknown): Promise<CollectorLink | null> {
  return resolveBinLink(secret);
}

export async function photosSentToday(linkId: string) {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  return prisma.toolPhoto.count({ where: { siteLinkId: linkId, createdAt: { gte: since } } });
}

// The address a link is sent as: SITE_BASE_URL (the tunnel's public address)
// when set, otherwise wherever the office is looking at Operations from.
export function siteUrl(secret: string, fallbackOrigin: string) {
  const base = (process.env.SITE_BASE_URL || fallbackOrigin).replace(/\/+$/, "");
  return `${base}/site/${secret}`;
}
