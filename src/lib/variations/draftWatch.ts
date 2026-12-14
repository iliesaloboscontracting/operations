// VDR-004 (Ilies approved 14 Dec 2026): when one person starts more than 100 variation docket drafts in a Sydney day, the
// owner is told - once a day per person, nobody else, no amounts. Marked first in PhotoCapNotice (person + day, the store the
// other once-a-day notices use), so a restart or two saves at once can't send it twice. The count is the database's
// (drafts.ts startDraft).
import { prisma } from "../prisma";
import { pushToUsers } from "../push";
import { OWNER_EMAIL } from "../owner";
import { isUniqueClash } from "./rules";
import { sydneyDay } from "./store";
import { manyDraftsAlert } from "./draftRules";

export async function tellOwnerManyDrafts(person: { id: string; name: string }, now = new Date()): Promise<boolean> {
  const key = { resourceId: person.id, cap: "VARIATION_DRAFTS", day: sydneyDay(now) };
  if (await prisma.photoCapNotice.findUnique({ where: { resourceId_cap_day: key }, select: { id: true } })) return false;
  try { await prisma.photoCapNotice.create({ data: key }); } catch (e) { if (isUniqueClash(e)) return false; throw e; }
  const owner = await prisma.user.findFirst({ where: { email: OWNER_EMAIL, active: true }, select: { id: true } });
  if (owner) await pushToUsers([owner.id], manyDraftsAlert(person.name), "normal");
  return true;
}
