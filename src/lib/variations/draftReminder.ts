// One reminder that a variation docket draft still needs the client's signature (Ilies, 14 Dec 2026: "yes to all 4, 3
// days is fine"). From the once-a-minute tick (instrumentation.ts), looking every 5 minutes, 7am to 5pm Sydney.
//
// Due: OPEN, last saved 3 full days ago or more, never reminded. Who: whoever may finish that draft NOW, asked of the one
// access rule (draftAccess.ts draftWhere) - live SUPERVISOR links first; a live HANDOVER link only when no supervisor link
// can open it. Never a DRIVER, POSTER, OFFICE or yard link, never the client. Nobody who can open it has a phone with
// alerts on -> nothing is sent and it isn't marked, so it goes when someone does.
//
// Once: `remindedAt` is set first, only if the draft is still OPEN, still the version read and not yet reminded - so two
// ticks, a restart, or a draft sent or saved that second can't send it twice (or at all). If the server stops between the
// mark and the push, that one reminder is lost rather than sent twice. Several due for one person = one push.
// Off: VARIATION_DRAFT_REMINDER=off, and whenever VARIATION_DOCKETS=off. No amounts, nothing typed in the docket.
import { prisma } from "../prisma";
import { liveLinks } from "../pushLinks";
import { pushPublicKey, pushToSiteLinks, siteLinkDevices } from "../push";
import { variationsOn } from "./rules";
import { REMIND_AFTER_MS, draftRemindersOn, inReminderHours, reminderAlert } from "./draftRules";
import { draftWhere } from "./draftAccess";
import { liveItemFor } from "./signLinkLock";

const g = globalThis as unknown as { __variationReminderAt?: number; __variationReminderBusy?: boolean };
const EVERY_MS = 5 * 60_000;
type Told = { links: Set<string>; drafts: Set<string> };

// pushes: who was told about which drafts. The release check passes a fake `now` and `force` (skips the 5 minutes).
export async function remindUnsignedDrafts(now = new Date(), force = false): Promise<{ reminded: string[]; pushes: { links: string[]; drafts: string[] }[] }> {
  const none = { reminded: [], pushes: [] };
  if (!draftRemindersOn() || !variationsOn() || !pushPublicKey() || !inReminderHours(now)) return none;
  if (g.__variationReminderBusy || (!force && g.__variationReminderAt && now.getTime() - g.__variationReminderAt < EVERY_MS)) return none;
  g.__variationReminderBusy = true;
  g.__variationReminderAt = now.getTime();
  try {
    // Never an office draft (16 Dec 2026: no supervisor - it's the office's; draftWhere refuses it too).
    const due = { status: "OPEN", officeUserId: null, remindedAt: null, savedAt: { lte: new Date(now.getTime() - REMIND_AFTER_MS) } };
    if (!(await prisma.variationDraft.count({ where: due }))) return none;

    const found = new Map<string, { id: string; version: number; projectName: string; day: string }>();
    // Who to tell, and about which drafts: a person on their SUPERVISOR links (each shows all of theirs), or one hand-over
    // link (it shows its own job's only, so it's only ever told about those).
    const tell = new Map<string, Told>();
    const taken = new Set<string>(); // has someone already: a supervisor link first, else the first hand-over link that can open it
    for (const kind of ["SUPERVISOR", "HANDOVER"] as const) {
      const links = await prisma.siteLink.findMany({
        where: liveLinks({ kind, resourceId: { not: null } }, now),
        select: { id: true, jobId: true, resourceId: true, resource: { select: { name: true } } },
      });
      const heard = new Set((await siteLinkDevices(links.map((l) => l.id), now)).map((d) => d.siteLinkId));
      const bySupervisor = new Set<string>();
      for (const l of links.filter((x) => heard.has(x.id))) {
        const link = { id: l.id, kind, jobId: l.jobId, person: { id: l.resourceId, name: l.resource?.name ?? "" }, shared: false, toolboxes: [] };
        const rows = await prisma.variationDraft.findMany({
          where: { AND: [due, await draftWhere(link, now)] }, orderBy: [{ day: "asc" }, { id: "asc" }],
          select: { id: true, version: true, projectName: true, day: true },
        });
        const mine = rows.filter((r) => !taken.has(r.id));
        if (!mine.length) continue;
        const key = kind === "SUPERVISOR" ? `P:${l.resourceId}` : `L:${l.id}`;
        const t = tell.get(key) ?? { links: new Set<string>(), drafts: new Set<string>() };
        t.links.add(l.id);
        for (const r of mine) { found.set(r.id, r); t.drafts.add(r.id); (kind === "SUPERVISOR" ? bySupervisor : taken).add(r.id); }
        tell.set(key, t);
      }
      for (const id of bySupervisor) taken.add(id); // every supervisor who may finish it hears about it
    }

    const claimed = new Set<string>();
    for (const d of found.values()) {
      // VSL-008 (Ilies approved 16 Dec 2026): a draft that is with the client on a live link isn't the supervisor's to finish -
      // no reminder (and not marked, so it's reminded later if the link is cancelled or runs out).
      if (await liveItemFor(d.id, now)) continue;
      const r = await prisma.variationDraft.updateMany({ where: { id: d.id, status: "OPEN", version: d.version, remindedAt: null }, data: { remindedAt: now } });
      if (r.count === 1) claimed.add(d.id);
    }
    const pushes: { links: string[]; drafts: string[] }[] = [];
    for (const p of tell.values()) {
      const ids = [...p.drafts].filter((id) => claimed.has(id));
      const open = ids.length ? await prisma.variationDraft.findMany({ where: { id: { in: ids }, status: "OPEN" }, orderBy: [{ day: "asc" }, { id: "asc" }], select: { id: true, projectName: true, day: true } }) : [];
      const msg = reminderAlert(open);
      if (!msg) continue;
      pushes.push({ links: [...p.links], drafts: open.map((d) => d.id) });
      await pushToSiteLinks([...p.links], msg, "normal").catch((e) => console.error("variation draft reminder", e instanceof Error ? e.name : "failed"));
    }
    return { reminded: [...claimed], pushes };
  } finally {
    g.__variationReminderBusy = false;
  }
}
