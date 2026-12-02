// Shift start alert (Ilies, 2 Dec 2026: "An alert 15 minutes before your shift starts, and at the finish time if anyone
// is still signed in"): 15 minutes before a job's start on the board, each live SUPERVISOR link of the job's crew and the
// job's hand-over link gets "Good morning <First> - <site> starts at <start>." ("Good evening" for a night shift) - the
// first name of the link's own person (a hand-over link: the stand-in's). Once per job per link (ShiftReminder, kind
// SHIFT_START:<link id>), and up to the start itself if the server was busy (a 15-minute window). A job with no clear start
// (its own or the project's usual hours), a job not running, cancelled, stood down or completed, and the TEST project
// get nothing. Kill switch SHIFT_START_ALERT=off. Run once a minute from instrumentation.ts. No money.
import { prisma } from "./prisma";
import { jobSiteLinks, pushToSiteLinks } from "./push";
import { sydneyDay } from "./signinFlags";
import { effectiveTimes, jobStart } from "./shiftTimes";
import { isTestProject } from "./findings/config";

export const START_KIND = "SHIFT_START";
export const START_BEFORE_MIN = 15;
const LATE_LIMIT_MIN = 15; // server was busy at the time? still send, up to the start itself
export const shiftStartAlertOff = (env: Record<string, string | undefined> = process.env) => (env.SHIFT_START_ALERT ?? "").trim().toLowerCase() === "off";

const shiftDay = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

// "Good morning Omar - Myer starts at 7am." (night shifts: "Good evening"). No name -> no name.
export function shiftStartMessage(personName: string | null | undefined, site: string, start: string, shift: string) {
  const first = (personName ?? "").trim().split(/\s+/)[0];
  const hello = shift === "NIGHT" ? "Good evening" : "Good morning";
  return { title: `${hello}${first ? ` ${first}` : ""} - ${site} starts at ${start}.`, body: "Tap to open sign-in for your crew." };
}

// at: the moment to check for (the release check passes a fake one). sent: "<jobId>|<linkId>" for each alert; targets:
// the links each job's alert went to.
export async function alertShiftStart(at = new Date()): Promise<{ sent: string[]; targets: Record<string, string[]> }> {
  const sent: string[] = [];
  const targets: Record<string, string[]> = {};
  if (shiftStartAlertOff()) return { sent, targets };
  const now = at.getTime();
  const today = sydneyDay(at);
  // Yesterday (a night shift dated yesterday that starts after midnight) to tomorrow (a start just after midnight).
  const days = [shiftDay(today, -1), today, shiftDay(today, 1)];
  const jobs = await prisma.job.findMany({
    where: {
      date: { in: days.map((d) => new Date(`${d}T00:00:00.000Z`)) }, cancelledAt: null, notRunning: false,
      status: { notIn: ["COMPLETED", "INACTIVE", "STOOD_DOWN", "CANCELLED"] },
    },
    select: {
      id: true, date: true, shift: true, title: true, startTime: true, endTime: true,
      project: { select: { name: true, dayStart: true, dayEnd: true, nightStart: true, nightEnd: true } },
      assignments: { select: { resourceId: true } },
    },
  });
  for (const j of jobs) {
    const site = j.project?.name ?? j.title;
    if (isTestProject(j.project?.name) || isTestProject(j.title)) continue;
    const times = effectiveTimes(j, j.project); // the job's own, else the project's usual hours
    const start = jobStart(j.date.toISOString().slice(0, 10), j.shift, times.start);
    if (!start || !times.start) continue;
    const due = start.getTime() - START_BEFORE_MIN * 60_000;
    if (now < due || now > due + LATE_LIMIT_MIN * 60_000) continue;
    const links = await jobSiteLinks(j.id, j.assignments.map((a) => a.resourceId), at);
    targets[j.id] ??= [];
    const people = await prisma.resource.findMany({ where: { id: { in: links.map((l) => l.resourceId).filter((x): x is string => !!x) } }, select: { id: true, name: true } });
    const nameOf = new Map(people.map((p) => [p.id, p.name]));
    for (const l of links) {
      // Claim it first - the unique row (job + link) stops a second send if two checks overlap.
      const claimed = await prisma.shiftReminder.create({ data: { jobId: j.id, kind: `${START_KIND}:${l.id}` } }).catch(() => null);
      if (!claimed) continue;
      sent.push(`${j.id}|${l.id}`);
      targets[j.id].push(l.id);
      const msg = shiftStartMessage(l.resourceId ? nameOf.get(l.resourceId) : null, site, times.start, j.shift);
      await pushToSiteLinks([l.id], { ...msg, url: "?go=signin", tag: `shift-start-${j.id}` }, "high")
        .catch((e) => console.error("shift start alert", e instanceof Error ? e.message : "failed"));
    }
  }
  return { sent, targets };
}
