// SWMS sign-off, the data side (Ilies, 8 Dec 2026 - rules and wording in ./signoff.ts):
//   - signoffBoard(): the Documents page's "SWMS sign-off" tab - every project with running jobs today and the next 7
//     days: the current SWMS (or none), who is booked and hasn't signed it, who has signed it, labour hire tiles counted;
//   - signoffFlags(day): the board's "SWMS not signed" mark - { jobId: [resourceId...] } for that day;
//   - swmsSignTick(): the 5pm / 6am alerts (instrumentation.ts).
// Reads only (the alerts write their ShiftReminder claim rows). Names, sites and days - no money.
import { prisma } from "../prisma";
import { pushToSiteLinks, pushToUsers } from "../push";
import { liveLinks } from "../pushLinks";
import { isOwner } from "../owner";
import { isNotASite } from "../findings/config";
import { projectSwms } from "./store";
import { newSwmsRecipients, siteDocsOn, sydneyDay } from "./rules";
import {
  LOOKAHEAD_DAYS, NOT_RUNNING_STATUSES, addDays, alertWindow, claimKind, isSupervisorRole, needsToSign, ownerAlert, personAlert, supervisorAlert, swmsSignAlertsOff,
  type AlertWindow, type Booked,
} from "./signoff";

const MAX_PROJECTS = 80;
const midnight = (day: string) => new Date(`${day}T00:00:00.000Z`);
const isLabourHireTile = (r: { type: string; category: string | null }) => r.type === "HIRE" && (r.category ?? "").toUpperCase() === "LABOUR";

type JobRow = {
  id: string; date: Date; projectId: string | null; title: string;
  project: { id: string; name: string; jobNo: string | null } | null;
  assignments: { resourceId: string; role: string | null; resource: { name: string; type: string; category: string | null; active: boolean } }[];
};

// Running jobs from..to (Sydney dates, inclusive) on real sites, with their people and labour hire tiles.
async function runningJobs(from: string, to: string): Promise<JobRow[]> {
  const jobs = await prisma.job.findMany({
    where: { date: { gte: midnight(from), lte: midnight(to) }, projectId: { not: null }, cancelledAt: null, notRunning: false, status: { notIn: [...NOT_RUNNING_STATUSES] } },
    select: {
      id: true, date: true, projectId: true, title: true,
      project: { select: { id: true, name: true, jobNo: true } },
      assignments: { select: { resourceId: true, role: true, resource: { select: { name: true, type: true, category: true, active: true } } } },
    },
    orderBy: [{ date: "asc" }, { id: "asc" }], take: 2000,
  });
  return jobs.filter((j) => j.project && !isNotASite(j.project.name) && !isNotASite(j.title));
}

const bookedOf = (jobs: JobRow[]): Booked[] => jobs.flatMap((j) => j.assignments
  .filter((a) => a.resource.type === "PERSONNEL" && a.resource.active)
  .map((a) => ({ resourceId: a.resourceId, name: a.resource.name, day: j.date.toISOString().slice(0, 10), jobId: j.id, role: a.role })));

const byProject = (jobs: JobRow[]) => {
  const m = new Map<string, JobRow[]>();
  for (const j of jobs) m.set(j.projectId!, [...(m.get(j.projectId!) ?? []), j]);
  return m;
};

async function signedKeys(fileId: string) {
  return (await prisma.swmsSignature.findMany({ where: { fileId }, select: { personKey: true } })).map((s) => s.personKey);
}

// ---------- the tab ----------

export async function signoffBoard(now = new Date()) {
  const from = sydneyDay(now);
  const to = addDays(from, LOOKAHEAD_DAYS);
  const groups = [...byProject(await runningJobs(from, to)).entries()].slice(0, MAX_PROJECTS);
  const projects = [];
  for (const [pid, jobs] of groups) {
    const p = jobs[0].project!;
    const cur = (await projectSwms(pid)).current;
    const booked = bookedOf(jobs);
    const sigs = cur ? await prisma.swmsSignature.findMany({
      where: { fileId: cur.id }, orderBy: { createdAt: "asc" }, take: 500,
      select: { name: true, company: true, role: true, personKey: true, createdAt: true, runBy: true },
    }) : [];
    const needs = cur ? needsToSign(booked, sigs.map((s) => s.personKey)) : needsToSign(booked, []);
    // Signed an older version of this project's SWMS, but not the current one ("new version - sign again").
    const older = cur && needs.length ? new Set((await prisma.swmsSignature.findMany({
      where: { projectId: pid, fileId: { not: cur.id }, personKey: { in: needs.map((n) => `R:${n.resourceId}`) } }, select: { personKey: true },
    })).map((s) => s.personKey)) : new Set<string>();
    const hireTiles = jobs.flatMap((j) => j.assignments.filter((a) => isLabourHireTile(a.resource)).map((a) => `${j.id}|${a.resourceId}`));
    const days = [...new Set(jobs.map((j) => j.date.toISOString().slice(0, 10)))].sort();
    projects.push({
      id: pid, name: p.name, jobNo: p.jobNo, firstDay: days[0], days,
      swms: cur ? { id: cur.id, version: cur.version, title: cur.title, uploadedAt: cur.createdAt.toISOString() } : null,
      needs: needs.map((n) => ({ ...n, signedOlder: older.has(`R:${n.resourceId}`) })),
      booked: new Set(booked.map((b) => b.resourceId)).size,
      labourHire: hireTiles.length,
      signed: sigs.map((s) => ({ name: s.name, company: s.company, role: s.role, at: s.createdAt.toISOString(), runBy: s.runBy })),
    });
  }
  // Worst first: people to sign (soonest first), then no SWMS, then all signed.
  projects.sort((a, b) => (b.needs.length && b.swms ? 1 : 0) - (a.needs.length && a.swms ? 1 : 0) || (a.swms ? 1 : 0) - (b.swms ? 1 : 0) || a.firstDay.localeCompare(b.firstDay) || a.name.localeCompare(b.name));
  return {
    from, to,
    projects,
    totals: {
      projects: projects.length,
      toSign: projects.reduce((s, p) => s + (p.swms ? p.needs.length : 0), 0),
      noSwms: projects.filter((p) => !p.swms).length,
    },
  };
}

// ---------- the board's flag ----------

// { jobId: [resourceId...] } - people on that day's jobs who haven't signed their project's current SWMS (projects with
// no SWMS uploaded are left out - nothing to sign).
export async function signoffFlags(day: string): Promise<Record<string, string[]>> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return {};
  const out: Record<string, string[]> = {};
  for (const [pid, jobs] of byProject(await runningJobs(day, day))) {
    const cur = (await projectSwms(pid)).current;
    if (!cur) continue;
    const signed = new Set(await signedKeys(cur.id));
    for (const b of bookedOf(jobs)) if (!signed.has(`R:${b.resourceId}`)) (out[b.jobId] ??= []).push(b.resourceId);
  }
  return out;
}

// ---------- the alerts ----------

const g = globalThis as unknown as { __swmsSignTickAt?: number; __swmsSignTickBusy?: boolean };
const EVERY_MS = 5 * 60_000;

// sent: "<projectId>|<resourceId>" for each person newly flagged this run (the release check passes a fake `at` and
// `force` to skip the five-minute spacing).
export async function swmsSignTick(at = new Date(), force = false): Promise<{ window: AlertWindow | null; sent: string[] }> {
  const sent: string[] = [];
  if (swmsSignAlertsOff() || !siteDocsOn()) return { window: null, sent };
  const w = alertWindow(at);
  if (!w) return { window: null, sent };
  if (!force && (g.__swmsSignTickBusy || (g.__swmsSignTickAt && at.getTime() - g.__swmsSignTickAt < EVERY_MS))) return { window: w, sent };
  g.__swmsSignTickBusy = true;
  g.__swmsSignTickAt = at.getTime();
  try {
    const owners = (await prisma.user.findMany({ where: { role: "ADMIN", active: true }, select: { id: true, email: true } })).filter((u) => isOwner(u.email)).map((u) => u.id);
    for (const [pid, jobs] of byProject(await runningJobs(w.day, w.day))) {
      const cur = (await projectSwms(pid)).current;
      if (!cur) continue; // nothing in the app to sign
      const needs = needsToSign(bookedOf(jobs), await signedKeys(cur.id));
      const fresh: typeof needs = [];
      for (const n of needs) {
        // Claim first - the unique row (job + kind) stops a second alert if two checks overlap or the server restarts.
        const claimed = await prisma.shiftReminder.create({ data: { jobId: [...n.jobIds].sort()[0], kind: claimKind(w.window, cur.id, n.resourceId) } }).catch(() => null);
        if (claimed) fresh.push(n);
      }
      if (!fresh.length) continue;
      const project = jobs[0].project!;
      const names = fresh.map((n) => n.name);
      sent.push(...fresh.map((n) => `${pid}|${n.resourceId}`));
      const quiet = (e: unknown) => console.error("swms sign alert", e instanceof Error ? e.message : "failed");
      // The owner: one push for the project.
      if (owners.length) await pushToUsers(owners, ownerAlert({ projectId: pid, projectName: project.name, window: w.window, day: w.day, names, version: cur.version }), "normal").catch(quiet);
      // That day's supervisors (live SUPERVISOR links of the crew) and the jobs' hand-over links.
      const crewIds = [...new Set(jobs.flatMap((j) => j.assignments.map((a) => a.resourceId)))];
      const links = await prisma.siteLink.findMany({
        where: liveLinks({ OR: [{ kind: "SUPERVISOR", resourceId: { in: crewIds } }, { kind: "HANDOVER", jobId: { in: jobs.map((j) => j.id) } }] }, at),
        select: { id: true, kind: true, resourceId: true, jobId: true },
      });
      const supLinks = newSwmsRecipients(jobs.map((j) => ({ id: j.id, crewIds: j.assignments.map((a) => a.resourceId) })), links);
      const nameOf = new Map(jobs.flatMap((j) => j.assignments.map((a) => [a.resourceId, a.resource.name] as const)));
      const supervisorsFirst = links.filter((l) => supLinks.includes(l.id))
        .sort((a, b) => Number(isSupervisorRole(roleOf(jobs, b.resourceId))) - Number(isSupervisorRole(roleOf(jobs, a.resourceId))));
      for (const l of supervisorsFirst) {
        await pushToSiteLinks([l.id], supervisorAlert({ projectId: pid, projectName: project.name, window: w.window, day: w.day, names, selfName: l.resourceId ? nameOf.get(l.resourceId) : null }), "normal").catch(quiet);
      }
      // The person themselves, on their own SUPERVISOR or DRIVER link (a supervisor already told above isn't told twice).
      const toldPeople = new Set(supervisorsFirst.map((l) => l.resourceId).filter(Boolean));
      const own = await prisma.siteLink.findMany({
        where: liveLinks({ kind: { in: ["SUPERVISOR", "DRIVER"] }, resourceId: { in: fresh.map((n) => n.resourceId) } }, at),
        select: { id: true, kind: true, resourceId: true },
      });
      for (const n of fresh) {
        if (toldPeople.has(n.resourceId)) continue;
        for (const l of own.filter((x) => x.resourceId === n.resourceId)) {
          await pushToSiteLinks([l.id], personAlert({ name: n.name, projectName: project.name, window: w.window, day: w.day, projectId: pid, kind: l.kind }), "normal").catch(quiet);
        }
      }
    }
  } finally {
    g.__swmsSignTickBusy = false;
  }
  return { window: w, sent };
}

const roleOf = (jobs: JobRow[], resourceId: string | null) => (resourceId ? jobs.flatMap((j) => j.assignments).find((a) => a.resourceId === resourceId)?.role ?? null : null);
