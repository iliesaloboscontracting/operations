// Sign-out reminders (24 Oct 2026; at the finish time since 2 Dec 2026 - Ilies: "An alert 15 minutes before your shift
// starts, and at the finish time if anyone is still signed in"): at a job's finish time on the board, if anyone on that
// job is still signed in, the job's supervisors (and its hand-over link) get a phone alert ("Swiss Hotel - shift
// finished at 3:30pm" / "4 still signed in: ... Tap to sign them out."). Up to an hour late if the server was down at the
// time. Sent once per job (ShiftReminder SIGNOUT_END; a job already reminded the old way, 20 minutes before - SIGNOUT_20 -
// never gets a second one). A job with no times of its own uses its project's usual hours for that shift; with neither
// (or unclear ones) it gets no reminder - those are flagged to Ilies by the daily check instead.
// Kill switch SIGNOUT_REMINDER=off. Run once a minute from instrumentation.ts. No money.
import { prisma } from "./prisma";
import { jobSiteLinks, pushToSiteLinks } from "./push";
import { sydneyDay } from "./signinFlags";
import { effectiveTimes, jobFinish } from "./shiftTimes";

export const SIGNOUT_KIND = "SIGNOUT_END";
const OLD_KIND = "SIGNOUT_20"; // the 20-minutes-before reminder, until 2 Dec 2026
const LATE_LIMIT_MIN = 60; // server was down at the time? still send up to an hour after the finish
export const signOutReminderOff = (env: Record<string, string | undefined> = process.env) => (env.SIGNOUT_REMINDER ?? "").trim().toLowerCase() === "off";

const dayBefore = (day: string) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
};

// The alert's words: the site, the finish, who's still signed in (5 names, then "+N more").
export function signOutMessage(site: string, end: string, names: string[]) {
  const shown = names.slice(0, 5).join(", ") + (names.length > 5 ? ` +${names.length - 5} more` : "");
  return { title: `${site} - shift finished at ${end}`, body: `${names.length} still signed in: ${shown}. Tap to sign them out.` };
}

// at: the moment to check for (the release check passes a fake one). sent / targets: the jobs reminded and the links
// each went to (PS-024).
export async function remindAtFinish(at = new Date()): Promise<{ sent: string[]; targets: Record<string, string[]> }> {
  const sent: string[] = [];
  const targets: Record<string, string[]> = {};
  if (signOutReminderOff()) return { sent, targets };
  const now = at.getTime();
  const today = sydneyDay(at);
  // Yesterday too: a night shift that started yesterday finishes this morning.
  const days = [dayBefore(today), today];
  const jobs = await prisma.job.findMany({
    where: { date: { in: days.map((d) => new Date(`${d}T00:00:00.000Z`)) }, status: { notIn: ["COMPLETED", "INACTIVE", "STOOD_DOWN", "CANCELLED"] }, cancelledAt: null },
    select: {
      id: true, date: true, shift: true, startTime: true, endTime: true,
      project: { select: { name: true, dayStart: true, dayEnd: true, nightStart: true, nightEnd: true } },
      assignments: { select: { resourceId: true } },
    },
  });
  for (const j of jobs) {
    const times = effectiveTimes(j, j.project); // the job's own, else the project's usual hours
    const finish = jobFinish(j.date.toISOString().slice(0, 10), j.shift, times.start, times.end);
    if (!finish) continue;
    if (now < finish.getTime() || now > finish.getTime() + LATE_LIMIT_MIN * 60_000) continue;
    const done = await prisma.shiftReminder.findFirst({ where: { jobId: j.id, kind: { in: [SIGNOUT_KIND, OLD_KIND] } }, select: { id: true } });
    if (done) continue;

    const still = await prisma.siteAttendance.findMany({
      where: { jobId: j.id, signOutAt: null, status: { not: "REJECTED" } },
      select: { workerName: true, resource: { select: { name: true } } },
    });
    // Claim it first - the unique row stops a second send if two checks overlap.
    const claimed = await prisma.shiftReminder.create({ data: { jobId: j.id, kind: SIGNOUT_KIND, people: still.length } }).catch(() => null);
    if (!claimed || !still.length) continue;

    // PS-023: live links only - not switched off, not run out, the person still active (lib/pushLinks.ts).
    const links = await jobSiteLinks(j.id, j.assignments.map((a) => a.resourceId), at);
    sent.push(j.id);
    targets[j.id] = links.map((l) => l.id);
    const msg = signOutMessage(j.project?.name ?? "Site", times.end ?? "", still.map((a) => a.resource?.name ?? a.workerName ?? "Someone"));
    await pushToSiteLinks(links.map((l) => l.id), { ...msg, url: "?go=signin", tag: `signout-${j.id}` }, "high")
      .catch((e) => console.error("sign-out reminder", e instanceof Error ? e.message : "failed"));
  }
  return { sent, targets };
}
