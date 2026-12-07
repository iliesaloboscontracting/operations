// SWMS sign-off (Ilies, 8 Dec 2026: "i need a tab that allows me to see whos signed the swms and who needs to.. any new
// allocation of someone to a site that hasnt been there needs to be flagged and me and the onsite supervisor that day
// that the swms needs to be signed. or if they already have a link a alert sent to them to be able to let them know to
// sign" - then "5pm day before + 6am on the day", "Hasn't signed the current version", "Managers, Admins and Alex").
//
// Who needs to sign: a Labour-register person (Resource type PERSONNEL) booked on the board on a running job of a project
// today or in the next 7 days, who hasn't signed that project's CURRENT SWMS version (SwmsSignature personKey
// R:<resourceId>). Labour hire tiles are counted, never named - the hire worker's name is only known when they sign in,
// and they sign on at the pre-start like everyone else. A project with no SWMS uploaded shows "No SWMS uploaded" on the
// tab, and nobody is alerted about it (there is nothing in the app to sign). The Yard and TEST projects are never sites.
//
// Alerts (instrumentation tick): from 5pm Sydney (until midnight) for tomorrow's board, and from 6am (until 2pm) for
// today's - once per person + project + SWMS version + window (ShiftReminder kind SWMS_SIGN:<EVE|MORN>:<file>:<person>),
// so someone put on the board later still gets flagged in the same window. To: the owner (one push a project), the live
// SUPERVISOR links of that day's crew and the jobs' hand-over links ("get them to sign at the pre-start"), and the person
// themselves if they have a live SUPERVISOR or DRIVER link. Names and sites only - no money. Kill switch
// SWMS_SIGN_ALERTS=off (the tab and the board flag still show). Plain rules, no server imports - `npm test`.

export const SIGN_KIND = "SWMS_SIGN";
export const LOOKAHEAD_DAYS = 7;
export const swmsSignAlertsOff = (env: Record<string, string | undefined> = process.env) => (env.SWMS_SIGN_ALERTS ?? "").trim().toLowerCase() === "off";

// The jobs that count: on the board and running (the same statuses alertNewSwms leaves out).
export const NOT_RUNNING_STATUSES = ["INACTIVE", "STOOD_DOWN", "CANCELLED", "COMPLETED"] as const;

const sydneyParts = (d: Date) => {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(d);
  const get = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return { day: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) };
};

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export type AlertWindow = { window: "EVE" | "MORN"; day: string };
// 5pm-midnight Sydney: tomorrow's board ("EVE"); 6am-2pm: today's ("MORN"); otherwise no alerts.
export const EVE_FROM_HOUR = 17;
export const MORN_FROM_HOUR = 6;
export const MORN_UNTIL_HOUR = 14;
export function alertWindow(now: Date): AlertWindow | null {
  const { day, hour } = sydneyParts(now);
  if (hour >= EVE_FROM_HOUR) return { window: "EVE", day: addDays(day, 1) };
  if (hour >= MORN_FROM_HOUR && hour < MORN_UNTIL_HOUR) return { window: "MORN", day };
  return null;
}

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// "Wed 9 Dec"
export function dayLabel(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return day;
  return `${DOW[d.getUTCDay()]} ${d.getUTCDate()} ${MON[d.getUTCMonth()]}`;
}

export const firstName = (name: string | null | undefined) => (name ?? "").trim().split(/\s+/)[0] ?? "";
export const isSupervisorRole = (role: string | null | undefined) => role === "Supervisor" || role === "Lead";

export type Booked = { resourceId: string; name: string; day: string; jobId: string; role: string | null };
export type Needs = { resourceId: string; name: string; firstDay: string; days: string[]; jobIds: string[]; role: string | null };

// Everyone booked who hasn't signed: one row a person (their first booked day, every day and job they're on), earliest
// day first, then by name. signedKeys are SwmsSignature personKeys of the current version ("R:<resourceId>").
export function needsToSign(booked: readonly Booked[], signedKeys: Iterable<string>): Needs[] {
  const signed = new Set(signedKeys);
  const by = new Map<string, Needs>();
  for (const b of [...booked].sort((x, y) => x.day.localeCompare(y.day) || x.jobId.localeCompare(y.jobId))) {
    if (signed.has(`R:${b.resourceId}`)) continue;
    const n = by.get(b.resourceId);
    if (!n) by.set(b.resourceId, { resourceId: b.resourceId, name: b.name, firstDay: b.day, days: [b.day], jobIds: [b.jobId], role: b.role });
    else {
      if (!n.days.includes(b.day)) n.days.push(b.day);
      if (!n.jobIds.includes(b.jobId)) n.jobIds.push(b.jobId);
      if (!n.role && b.role) n.role = b.role;
    }
  }
  return [...by.values()].sort((a, b) => a.firstDay.localeCompare(b.firstDay) || a.name.localeCompare(b.name));
}

// "Jonetani, Rio and Tom" - first names, at most 6, then "+N more".
export function nameList(names: readonly string[], max = 6): string {
  const f = [...new Set(names.map((n) => firstName(n) || n))].filter(Boolean);
  const shown = f.slice(0, max);
  const more = f.length - shown.length;
  if (more > 0) return `${shown.join(", ")} +${more} more`;
  if (shown.length <= 1) return shown.join("");
  return `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
}

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const site = (projectName: string) => cut((projectName ?? "").trim() || "your job", 60);
const when = (w: AlertWindow["window"], day: string) => (w === "MORN" ? `today (${dayLabel(day)})` : `tomorrow (${dayLabel(day)})`);

// The tab, opened on one project. Always a path on this app.
export function signoffHref(projectId?: string | null): string {
  const pid = projectId && /^[A-Za-z0-9_-]{1,64}$/.test(projectId) ? projectId : null;
  return `/documents?tab=signoff${pid ? `&projectId=${encodeURIComponent(pid)}` : ""}`;
}

export type Msg = { title: string; body: string; url: string; tag: string };

// To the owner, one a project a window: "SWMS not signed - Carlora Homestead" / "Jonetani and Rio are on tomorrow (Wed 9
// Dec) and haven't signed the SWMS (v1)."
export function ownerAlert(o: { projectId: string; projectName: string; window: AlertWindow["window"]; day: string; names: readonly string[]; version: number | null }): Msg {
  const many = new Set(o.names.map((n) => firstName(n) || n)).size > 1;
  return {
    title: cut(`SWMS not signed - ${site(o.projectName)}`, 80),
    body: cut(`${nameList(o.names)} ${many ? "are" : "is"} on ${when(o.window, o.day)} and ${many ? "haven't" : "hasn't"} signed the SWMS${o.version ? ` (v${o.version})` : ""}.`, 160),
    url: signoffHref(o.projectId),
    tag: `swms-sign-${o.projectId}-${o.day}`,
  };
}

// To that day's supervisor links (and the jobs' hand-over links): "Get Jonetani and Rio to sign the SWMS at the
// pre-start." A supervisor who is on the list themselves reads "you" for their own name.
export function supervisorAlert(o: { projectName: string; window: AlertWindow["window"]; day: string; names: readonly string[]; selfName?: string | null; projectId: string }): Msg {
  const self = firstName(o.selfName);
  const others = o.names.filter((n) => !self || firstName(n) !== self);
  const includesSelf = !!self && others.length < o.names.length;
  const who = others.length ? `${nameList(others)}${includesSelf ? " and you" : ""}` : "you";
  return {
    title: cut(`SWMS to sign - ${site(o.projectName)}`, 80),
    body: cut(`${who === "you" ? "You haven't" : `${who} haven't`} signed the SWMS for ${when(o.window, o.day)} - sign on at the pre-start.`, 160),
    url: "?go=docs",
    tag: `swms-sign-${o.projectId}-${o.day}`,
  };
}

// To the person themselves (their own SUPERVISOR or DRIVER link).
export function personAlert(o: { name: string; projectName: string; window: AlertWindow["window"]; day: string; projectId: string; kind: string }): Msg {
  const first = firstName(o.name);
  return {
    title: cut(`${first ? `${first}, sign` : "Sign"} the site SWMS`, 80),
    body: cut(`You're on ${site(o.projectName)} ${when(o.window, o.day)} - sign the SWMS with your supervisor at the pre-start.`, 160),
    url: o.kind === "SUPERVISOR" ? "?go=docs" : "",
    tag: `swms-sign-${o.projectId}-${o.day}`,
  };
}

// The claim that stops a second alert to the same person for the same project, version and window.
export const claimKind = (w: AlertWindow["window"], fileId: string, resourceId: string) => `${SIGN_KIND}:${w}:${fileId}:${resourceId}`;
