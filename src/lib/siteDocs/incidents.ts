// Incident reports (Ilies approved 25 Nov 2026, decision 4). Sent from the supervisor's link; read ONLY by the owner,
// DIRECTOR and (since 9 Dec 2026) COORDINATOR logins (/incidents, /directors/incidents - guardIncidentReaders; their
// updates guardIncidentEditors). After Send the link gets back the number, the date and the type, and never the details
// again. Classed by the law (incidentLaw.ts, 9 Dec 2026): a notifiable report gets its regulator-notification record and
// the notifiable alert; a minor one is "handled in-house" with no SafeWork wording. Phone alerts never carry a health
// detail. Nothing here goes to any AI (the Assistant's tools and LCI never read it). Immutable: no update or delete path;
// follow-up is IncidentEvent and the SafeWork record IncidentRegulatorEvent (both append-only). Typed words are
// untrusted data. IL-001: a report's class can be changed after Send (IncidentClassEvent, append-only) - the newest
// decides the class everywhere; the values sent stay on the report and are shown.
import { prisma } from "../prisma";
import type { ResolvedLink } from "../siteLinks";
import { fromSydneyLocal } from "../shiftTimes";
import { pushToUsers } from "../push";
import { OWNER_EMAIL, isOwner } from "../owner";
import { BUILDING_AGENT_EMAIL } from "../session";
import { linkLabel } from "../dailyLog/money";
import { readSignature } from "./checks";
import { crewOf, docJob, jsonList, overCap, serial } from "./store";
import {
  LAW_FORM, classWords, classifyIncident, countedS37, incidentEmail, lawSections, otherLines, possiblyNotifiable, shockCounts, shockSourceLabel, notifiableAlertsOn, regulatorLabel, s36Label, s37Label,
  type LawClass, type RegulatorKind,
} from "./incidentLaw";
import {
  EVENT_LABEL, STATUS_LABEL, alertRecipients, allocateNumber, incidentAlert, incidentEvent, incidentNo, incidentStatus, linkMayUse, notifiableAlert, notifiableAlertBare,
  notifiableRecipients, parseIncident, parseReclass, parseRegulator, personKey, reclassOn, pickCrew, safeworkLabel, scrubbedError, siteDocsOn, sydneyDay, treatmentLabel, typeLabel,
  type EventKind, type IncidentStatus,
} from "./rules";

type Fail = { error: string; status: number };
const ID = /^[a-z0-9]{10,40}$/;

// What the link gets back after Send - and all it ever gets about a report: its number, the date and the type.
export type LinkIncidentDTO = { number: string; day: string; type: string; sentAt: string };

export async function sendIncident(link: ResolvedLink, body: Record<string, unknown>, now = new Date()): Promise<{ incident: LinkIncidentDTO } | Fail> {
  if (!linkMayUse(link)) return { error: "This link can't do that.", status: 403 };
  const p = parseIncident(body, now, fromSydneyLocal);
  if ("error" in p) return { error: p.error, status: 400 };
  const job = await docJob(link, p.jobId, now);
  if (!job) return { error: "That job isn't one of yours today.", status: 403 };
  const crew = await crewOf(job.id, null); // the supervisor can be involved too
  const people: { name: string; company: string | null; staff: boolean; key: string }[] = [];
  for (const id of p.people) {
    const c = pickCrew(crew, id);
    if ("error" in c) return { error: c.error, status: 400 };
    people.push({ name: linkLabel(c.workerName, "Crew member"), company: c.resourceId ? null : c.company ? linkLabel(c.company, "") || null : null, staff: !!c.resourceId, key: personKey(c) });
  }
  const sig = readSignature(p.signature, "Supervisor");
  if ("error" in sig) return { error: sig.error, status: 400 };
  if (p.photoIds.length) {
    const rows = await prisma.mediaObject.findMany({ where: { id: { in: p.photoIds } }, select: { id: true, area: true, siteLinkId: true, jobId: true, state: true, kind: true } });
    const ok = p.photoIds.every((id) => { const m = rows.find((x) => x.id === id); return !!m && m.area === "INCIDENT" && m.siteLinkId === link.id && m.jobId === job.id && m.state === "READY" && m.kind === "PHOTO"; });
    if (!ok) return { error: "A photo couldn't be found - add it again.", status: 400 };
  }
  const made = await serial(async (): Promise<{ id: string; number: number } | Fail> => {
    if (await overCap("incidents", link.id, now)) return { error: "That's a lot of reports today - call the office.", status: 429 };
    // SD-003 (Ilies approved 26 Nov 2026): a failed save is rethrown with the database's code only - the error a
    // database gives can quote the row, and nothing typed on the report (health details) may reach a log.
    let made: { number: number; row: { id: string } };
    try {
      made = await allocateNumber(
      async () => (await prisma.incidentReport.aggregate({ _max: { number: true } }))._max.number ?? 0,
      (number) => prisma.incidentReport.create({
        data: {
          number, jobId: job.id, projectId: job.projectId, day: job.day, projectName: job.projectName.slice(0, 200), jobNo: job.jobNo,
          type: p.type, treatment: p.treatment, bodyPart: p.bodyPart, occurredAt: p.occurredAt, location: p.location,
          people: JSON.stringify(people.map(({ key: _k, ...x }) => x)), others: p.others, whatHappened: p.whatHappened, immediateAction: p.immediateAction,
          witnesses: p.witnesses, serious: p.serious, notifiable: p.notifiable, promptShown: p.promptShown, safeworkCalled: p.safeworkCalled,
          photoIds: JSON.stringify(p.photoIds), supervisorName: link.person.name.slice(0, 80), resourceId: link.person.id, siteLinkId: link.id, linkKind: link.kind,
          form: LAW_FORM, lawClass: p.lawClass, lawReasons: JSON.stringify(p.lawReasons), s36Items: JSON.stringify(p.s36), s37Items: JSON.stringify(p.s37), shockSource: p.shockSource,
          injuredKeys: JSON.stringify(p.injured.map((k) => (k.startsWith("P:") ? `P${p.people.indexOf(k.slice(2))}` : `O${k.slice(2)}`))),
          signature: { create: { png: sig.png, bytes: sig.bytes, sha256: sig.sha256 } },
        },
        select: { id: true, number: true, day: true, type: true, createdAt: true },
      }),
      );
    } catch (e) {
      throw scrubbedError("Saving an incident report", e);
    }
    return { id: made.row.id, number: made.number };
  });
  if ("error" in made) return made;
  // The alert never holds up (or fails) the send.
  void alertIncident(made.id).catch((e) => console.error("incident alert", e instanceof Error ? e.message : "failed"));
  return { incident: { number: incidentNo(made.number), day: job.day, type: p.type, sentAt: now.toISOString() } };
}

// The phone alert when a report is sent. -> devices reached.
// - NOTIFIABLE by the law (option A, Ilies 9 Dec 2026): "Notifiable incident INC-0004 - <site> - <class>. Open the
//   report." to the owner, every active DIRECTOR login and every active COORDINATOR login (Alex: "full access", 9 Dec
//   2026) - the number, the site and the class only. INCIDENT_NOTIFIABLE_ALERTS=off -> the owner-only push below.
// - Everything else (and every report on the old form): "Incident report INC-0004 sent - <project> (<supervisor>)" to
//   the owner's own phones only, as before. Never a health detail.
// IL-007 (Ilies approved 9 Dec 2026): a notifiable message that can't be made (e.g. the site's name is refused) is sent
// as "Notifiable incident INC-0004. Open the report." with no site; if even that is refused, the owner-only alert.
export async function alertIncident(id: string): Promise<number> {
  if (!siteDocsOn()) return 0;
  const d = await prisma.incidentReport.findUnique({ where: { id }, select: { id: true, number: true, projectName: true, supervisorName: true, form: true, lawClass: true, lawReasons: true, s37Items: true, shockSource: true } });
  if (!d) return 0;
  if (d.form && d.lawClass === "NOTIFIABLE" && notifiableAlertsOn()) {
    const sent = await pushNotifiable({ id: d.id, number: d.number, projectName: d.projectName, reasons: jsonList(d.lawReasons ?? "[]"), s37: countedS37(jsonList(d.s37Items ?? "[]"), d.shockSource) });
    if (sent !== null) return sent;
  }
  return ownerAlert(d);
}
// The notifiable push to the owner, every active DIRECTOR and COORDINATOR (never the Building Agent). -> devices
// reached, or null when no message could be made for someone (then the caller sends the owner-only alert).
export async function pushNotifiable(d: { id: string; number: number; projectName: string; reasons: string[]; s37: string[] }): Promise<number | null> {
  const users = await prisma.user.findMany({
    where: { active: true, OR: [{ email: OWNER_EMAIL }, { role: { in: ["DIRECTOR", "COORDINATOR"] } }] },
    select: { id: true, email: true, role: true, active: true },
  });
  const to = notifiableRecipients(users, OWNER_EMAIL, BUILDING_AGENT_EMAIL, d.id);
  const msgs = to.map((u) => ({ u, msg: notifiableAlert(d, u.url) ?? notifiableAlertBare(d, u.url) }));
  if (msgs.some((m) => !m.msg)) return null;
  let sent = 0;
  for (const { u, msg } of msgs) if (msg) sent += await pushToUsers([u.id], msg, "high");
  return sent;
}
async function ownerAlert(d: { id: string; number: number; projectName: string; supervisorName: string }): Promise<number> {
  const msg = incidentAlert({ id: d.id, number: d.number, projectName: d.projectName, supervisor: d.supervisorName });
  if (!msg) return 0;
  const users = await prisma.user.findMany({ where: { active: true, email: OWNER_EMAIL }, select: { id: true, email: true, active: true } });
  const to = alertRecipients(users, OWNER_EMAIL);
  return to.length ? pushToUsers(to, msg, "high") : 0;
}

// ---------- the owner / DIRECTOR / COORDINATOR views ----------

// Two kinds of report (Ilies, 9 Dec 2026): NOT notifiable -> "Handled in-house", no regulator line and no SafeWork
// wording anywhere; NOTIFIABLE -> its own layout with the regulator-notification record. A report sent on the old form
// (form null) shows exactly as it was stored, marked "old form"; its stored notifiable flag is what it showed then.
export type ReportKind = "MINOR" | "NOTIFIABLE" | "OLD_FORM";
export type IncidentRowDTO = {
  id: string; number: string; day: string; occurredAt: string; project: string; jobNo: string | null; type: string; typeLabel: string;
  treatment: string; treatmentLabel: string; notifiable: boolean; safework: string; supervisor: string; sentAt: string; status: IncidentStatus; statusLabel: string;
  kind: ReportKind; lawClass: LawClass | null; classWords: string; // "dangerous incident (electric shock)" - "" when not notifiable
  // IL-001: the newest class event's id (the page sends it back - another change since -> 409) and whether the class was
  // changed after Send. kind / lawClass / classWords / treatment above are the class in force (the newest change).
  classEventId: string | null; reclassified: boolean;
  // IL-003: "Possibly notifiable - check" - the office's list and page only (never the print, email, push or link).
  possiblyNotifiable: boolean;
  // Electric shock - the power source in force (key + words), null when no shock is ticked.
  shockSource: string | null; shockSourceLabel: string | null;
};
export type ClassEntryDTO = { kind: string; classLabel: string; treatmentLabel: string; s36: string[]; s37: string[]; shockSource: string | null; reason: string; by: string; at: string };
export type RegulatorEntryDTO = { id: string; kind: RegulatorKind; label: string; at: string | null; text: string | null; yes: boolean | null; by: string; recordedAt: string };
export type IncidentDetailDTO = IncidentRowDTO & {
  bodyPart: string; location: string; people: { name: string; company: string | null; staff: boolean }[]; others: string | null;
  whatHappened: string; immediateAction: string; witnesses: string | null; serious: boolean;
  injured: string[] | null; // IL-005: the names ticked "Injured?"; null = sent before the tick (see the attached report)
  phoneReportedPromptShown: boolean; // SD-006: what the phone said - the red SafeWork box was on its screen before Send
  photoIds: string[];
  linkKind: string; hasSignature: boolean;
  events: { kind: string; label: string; status: string; note: string; by: string; at: string }[];
  // The law form's answers (empty on the old form) and the sections they meet.
  s36: { key: string; label: string }[]; s37: { key: string; label: string }[]; lawSections: string;
  // The regulator-notification record - the current answer of each kind (newest) and every entry in order. IL-010(a):
  // shown whenever the report is notifiable OR has entries (a recorded notification never disappears); null otherwise.
  // regulatorOpen = new entries can be added (notifiable now). recordKept = "Classed not notifiable on <date> by <name>
  // - record kept" when the report isn't notifiable now but has entries or a stored phone answer.
  regulator: { current: Partial<Record<RegulatorKind, RegulatorEntryDTO>>; history: RegulatorEntryDTO[] } | null;
  regulatorOpen: boolean; recordKept: string | null;
  email: { subject: string; body: string }; // the "Email summary" - plain code, no recipient
  // IL-001: what the phone sent (kept as sent) and every change since, oldest first.
  sentAs: { classLabel: string; treatmentLabel: string; s36: string[]; s37: string[]; shockSource: string | null };
  classHistory: ClassEntryDTO[];
};
const ROW = {
  id: true, number: true, day: true, occurredAt: true, projectName: true, jobNo: true, type: true, treatment: true, notifiable: true, safeworkCalled: true,
  supervisorName: true, createdAt: true, form: true, lawClass: true, lawReasons: true, s36Items: true, s37Items: true, bodyPart: true, shockSource: true,
} as const;
type Row = {
  id: string; number: number; day: string; occurredAt: Date; projectName: string; jobNo: string | null; type: string; treatment: string; notifiable: boolean;
  safeworkCalled: string | null; supervisorName: string; createdAt: Date; form: string | null; lawClass: string | null; lawReasons: string | null;
  s36Items: string | null; s37Items: string | null; bodyPart: string; shockSource: string | null;
};
type ClassEv = {
  id: string; kind: string; treatment: string; s36Items: string; s37Items: string; lawClass: string; lawReasons: string; shockSource: string | null; reason: string; byName: string; createdAt: Date;
};
// The class in force: the newest RECLASS event, else what was sent (the law form's class; the old form has none).
// s37 = what's ticked; counted = the ticks that count (a battery / low voltage or static shock doesn't).
type Effective = {
  kind: ReportKind; cls: LawClass | null; reasons: string[]; s36: string[]; s37: string[]; counted: string[]; shockSource: string | null; treatment: string;
  lastEventId: string | null; reclass: ClassEv | null;
};
const lawClassOf = (x: string | null): LawClass | null => (x === "NOTIFIABLE" || x === "NOT_NOTIFIABLE" ? x : null);
export function effectiveClass(r: Row, evs: ClassEv[]): Effective {
  const last = evs.length ? evs[evs.length - 1] : null;
  const re = [...evs].reverse().find((e) => e.kind === "RECLASS") ?? null;
  if (re) {
    const cls = lawClassOf(re.lawClass);
    const s37 = jsonList(re.s37Items);
    return {
      kind: cls === "NOTIFIABLE" ? "NOTIFIABLE" : "MINOR", cls, reasons: jsonList(re.lawReasons), s36: jsonList(re.s36Items), s37, counted: countedS37(s37, re.shockSource),
      shockSource: re.shockSource, treatment: re.treatment, lastEventId: last?.id ?? null, reclass: re,
    };
  }
  const s37 = jsonList(r.s37Items ?? "[]");
  return {
    kind: reportKind(r), cls: r.form ? lawClassOf(r.lawClass) : null, reasons: jsonList(r.lawReasons ?? "[]"), s36: jsonList(r.s36Items ?? "[]"), s37,
    counted: countedS37(s37, r.shockSource), shockSource: r.shockSource, treatment: r.treatment, lastEventId: last?.id ?? null, reclass: null,
  };
}
const CLASS_EV = { id: true, kind: true, treatment: true, s36Items: true, s37Items: true, lawClass: true, lawReasons: true, shockSource: true, reason: true, byName: true, createdAt: true } as const;
async function classEventsOf(ids: string[]): Promise<Map<string, ClassEv[]>> {
  const ev = ids.length ? await prisma.incidentClassEvent.findMany({ where: { incidentId: { in: ids } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { ...CLASS_EV, incidentId: true } }) : [];
  const by = new Map<string, ClassEv[]>();
  for (const e of ev) by.set(e.incidentId, [...(by.get(e.incidentId) ?? []), e]);
  return by;
}
const classLabelOf = (kind: ReportKind, reasons: string[], s37: string[]) =>
  kind === "NOTIFIABLE" ? `Notifiable - ${classWords({ reasons, s37 })}` : kind === "MINOR" ? "Handled in-house (not notifiable)" : "Sent on the old form (before 9 Dec 2026)";
export const reportKind = (r: { form: string | null; lawClass: string | null }): ReportKind => (!r.form ? "OLD_FORM" : r.lawClass === "NOTIFIABLE" ? "NOTIFIABLE" : "MINOR");
// What the report counts as notifiable: the class in force. IL-002 (Ilies approved 9 Dec 2026): a report on the old form
// that hasn't been reclassified isn't classed under the law - not notifiable here (no SafeWork wording, no regulator
// record) and its email says "Notifiable: To be confirmed"; its stored flag is ignored.
const showsNotifiable = (e: Effective, _r?: unknown) => e.kind === "NOTIFIABLE";
const row = (r: Row, status: IncidentStatus, evs: ClassEv[]): IncidentRowDTO => {
  const e = effectiveClass(r, evs);
  const notifiable = showsNotifiable(e, r);
  return {
    id: r.id, number: incidentNo(r.number), day: r.day, occurredAt: r.occurredAt.toISOString(), project: r.projectName, jobNo: r.jobNo, type: r.type, typeLabel: typeLabel(r.type),
    // IL-010(a): the phone's stored answer is always shown, whatever the class now (old SafeWork answers as stored).
    treatment: e.treatment, treatmentLabel: treatmentLabel(e.treatment, e.kind === "OLD_FORM"), notifiable, safework: safeworkLabel(r.safeworkCalled),
    supervisor: r.supervisorName, sentAt: r.createdAt.toISOString(), status, statusLabel: STATUS_LABEL[status],
    kind: e.kind, lawClass: e.cls, classWords: e.kind === "NOTIFIABLE" ? classWords({ reasons: e.reasons, s37: e.counted }) : "",
    classEventId: e.lastEventId, reclassified: !!e.reclass,
    possiblyNotifiable: possiblyNotifiable({ cls: e.cls, treatment: e.treatment, bodyPart: r.bodyPart, hasClassEvents: evs.length > 0, shockNotCounted: e.s37.includes("ELECTRIC_SHOCK") && !shockCounts(e.shockSource) }),
    shockSource: e.s37.includes("ELECTRIC_SHOCK") ? e.shockSource : null, shockSourceLabel: e.s37.includes("ELECTRIC_SHOCK") ? shockSourceLabel(e.shockSource) : null,
  };
};
async function statusesOf(ids: string[]) {
  const ev = ids.length ? await prisma.incidentEvent.findMany({ where: { incidentId: { in: ids } }, select: { id: true, incidentId: true, status: true, createdAt: true } }) : [];
  const by = new Map<string, { id: string; status: string; createdAt: Date }[]>();
  for (const e of ev) by.set(e.incidentId, [...(by.get(e.incidentId) ?? []), e]);
  return new Map(ids.map((id) => [id, incidentStatus(by.get(id) ?? [])]));
}
export async function incidentList(): Promise<{ rows: IncidentRowDTO[] }> {
  const rows = await prisma.incidentReport.findMany({ orderBy: { number: "desc" }, take: 500, select: ROW });
  const st = await statusesOf(rows.map((r) => r.id));
  const ce = await classEventsOf(rows.map((r) => r.id));
  return { rows: rows.map((r) => row(r, st.get(r.id) ?? "OPEN", ce.get(r.id) ?? [])) };
}
const regulatorEntry = (e: { id: string; kind: string; happenedAt: Date | null; text: string | null; yes: boolean | null; byName: string; createdAt: Date }): RegulatorEntryDTO => ({
  id: e.id, kind: e.kind as RegulatorKind, label: regulatorLabel(e.kind), at: e.happenedAt ? e.happenedAt.toISOString() : null, text: e.text, yes: e.yes, by: e.byName, recordedAt: e.createdAt.toISOString(),
});
export async function incidentDetail(id: string): Promise<IncidentDetailDTO | null> {
  if (typeof id !== "string" || !ID.test(id)) return null;
  const d = await prisma.incidentReport.findUnique({
    where: { id },
    select: {
      ...ROW, bodyPart: true, location: true, people: true, others: true, whatHappened: true, immediateAction: true, witnesses: true, serious: true, promptShown: true,
      photoIds: true, linkKind: true, s36Items: true, injuredKeys: true, projectId: true, signature: { select: { id: true } },
    },
  });
  if (!d) return null;
  const events = await prisma.incidentEvent.findMany({ where: { incidentId: id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  let people: IncidentDetailDTO["people"] = [];
  try { const v = JSON.parse(d.people); if (Array.isArray(v)) people = v.filter((x) => x && typeof x.name === "string").map((x) => ({ name: String(x.name), company: typeof x.company === "string" ? x.company : null, staff: !!x.staff })); } catch { /* none */ }
  const evs = (await classEventsOf([id])).get(id) ?? [];
  const base = row(d, incidentStatus(events), evs);
  const eff = effectiveClass(d, evs);
  const s36 = eff.s36, s37 = eff.s37;
  // IL-010(a): the record is read whatever the class - a recorded notification never disappears.
  const regRows = await prisma.incidentRegulatorEvent.findMany({ where: { incidentId: id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  let regulator: IncidentDetailDTO["regulator"] = null;
  if (base.notifiable || regRows.length) {
    const history = regRows.map(regulatorEntry);
    const current: Partial<Record<RegulatorKind, RegulatorEntryDTO>> = {};
    for (const e of history) current[e.kind] = e; // the newest of each kind wins
    regulator = { current, history };
  }
  const hasNotified = regRows.some(safeworkInvolved);
  let recordKept: string | null = null;
  if (!base.notifiable && (regRows.length || d.safeworkCalled)) {
    const down = [...evs].reverse().find((e) => e.kind === "RECLASS" && e.lawClass !== "NOTIFIABLE");
    recordKept = down ? `Classed not notifiable on ${sydneyDate(down.createdAt)} by ${down.byName} - record kept`
      : base.kind === "OLD_FORM" ? "Old form - not classed under the law - record kept" : "Classed not notifiable - record kept";
  }
  // The site for the email: the project's name, and its address when the project has one.
  const project = d.projectId ? await prisma.project.findUnique({ where: { id: d.projectId }, select: { address: true } }) : null;
  const address = project?.address ? linkLabel(project.address, "") : "";
  const site = [linkLabel(d.projectName, "the job"), address].filter(Boolean).join(", ");
  const injured = injuredNames(d.injuredKeys, people, d.others);
  return {
    ...base,
    bodyPart: d.bodyPart, location: d.location, people, others: d.others, whatHappened: d.whatHappened, immediateAction: d.immediateAction, witnesses: d.witnesses,
    serious: d.serious, injured, phoneReportedPromptShown: d.promptShown, photoIds: jsonList(d.photoIds), linkKind: d.linkKind, hasSignature: !!d.signature,
    events: events.map((e) => ({ kind: e.kind, label: EVENT_LABEL[e.kind as EventKind] ?? e.kind, status: STATUS_LABEL[e.status as IncidentStatus] ?? e.status, note: e.note, by: e.byName, at: e.createdAt.toISOString() })),
    s36: s36.map((k) => ({ key: k, label: s36Label(k) })), s37: s37.map((k) => ({ key: k, label: s37Label(k) })),
    lawSections: base.kind === "OLD_FORM" ? "" : lawSections({ treatment: eff.treatment, s36, s37: eff.counted }),
    regulator, regulatorOpen: base.notifiable, recordKept,
    // IL-010(c) / IL-015: SafeWork involved (safeworkInvolved) but classed not notifiable now -> "To be confirmed", never "No".
    email: incidentEmail({ number: base.number, site, occurredAt: base.occurredAt, injured, notifiable: base.kind === "OLD_FORM" ? null : base.notifiable ? true : hasNotified ? null : false }),
    sentAs: {
      classLabel: classLabelOf(reportKind(d), jsonList(d.lawReasons ?? "[]"), countedS37(jsonList(d.s37Items ?? "[]"), d.shockSource)), treatmentLabel: treatmentLabel(d.treatment, !d.form),
      s36: jsonList(d.s36Items ?? "[]").map(s36Label), s37: jsonList(d.s37Items ?? "[]").map(s37Label), shockSource: shockSourceLabel(d.shockSource),
    },
    classHistory: evs.map((e) => ({
      kind: e.kind, classLabel: classLabelOf(e.lawClass === "NOTIFIABLE" ? "NOTIFIABLE" : "MINOR", jsonList(e.lawReasons), countedS37(jsonList(e.s37Items), e.shockSource)), treatmentLabel: treatmentLabel(e.treatment),
      s36: jsonList(e.s36Items).map(s36Label), s37: jsonList(e.s37Items).map(s37Label), shockSource: shockSourceLabel(e.shockSource), reason: e.reason, by: e.byName, at: e.createdAt.toISOString(),
    })),
  };
}
// IL-001: change a report's class after Send (append-only). basedOn = the newest class event the page showed (or null)
// - another change since -> 409. MINOR -> NOTIFIABLE sends the notifiable push, the first time it becomes notifiable.
// IL-010(b) (Ilies chose option A, 9 Dec 2026): once SafeWork has been told (a NOTIFIED entry), changing the report to
// not notifiable is for the owner or a DIRECTOR only - the coordinator gets 403. Other changes are unchanged.
export const DOWNGRADE_DENIED = "Only Ilies or a director can change this - SafeWork has been told.";
// IL-015 (Ilies approved 9 Dec 2026): "SafeWork involved" - any regulator entry that shows SafeWork knows: NOTIFIED, a
// REFERENCE number, or an INSPECTOR who attended (yes). One test, used by both the downgrade block above and the
// email's "To be confirmed" (incidentDetail).
export const safeworkInvolved = (e: { kind: string; yes: boolean | null }) => e.kind === "NOTIFIED" || e.kind === "REFERENCE" || (e.kind === "INSPECTOR" && e.yes === true);
export async function reclassify(id: string, who: { id: string; name: string; email?: string | null; role?: string | null }, body: Record<string, unknown>): Promise<{ classEventId: string; kind: ReportKind } | Fail> {
  if (!reclassOn()) return { error: "Changing the class is switched off for now.", status: 503 };
  if (typeof id !== "string" || !ID.test(id)) return { error: "not found", status: 404 };
  if (body.basedOn !== null && typeof body.basedOn !== "string") return { error: "Reload the page, then change the class.", status: 400 };
  const out = await serial(async (): Promise<{ classEventId: string; kind: ReportKind; alert: boolean } | Fail> => {
    const d = await prisma.incidentReport.findUnique({ where: { id }, select: ROW });
    if (!d) return { error: "not found", status: 404 };
    const evs = (await classEventsOf([id])).get(id) ?? [];
    const before = effectiveClass(d, evs);
    if ((before.lastEventId ?? null) !== body.basedOn) return { error: JUST_CHANGED, status: 409 };
    const p = parseReclass(body, d.type);
    if ("error" in p) return { error: p.error, status: 400 };
    // IL-003: "checked - not notifiable" only while the marker shows; the class stays as it is.
    // IL-012: the same condition as the marker on the page (row()), the battery / static shock included.
    if (p.kind === "CHECKED" && !possiblyNotifiable({ cls: before.cls, treatment: before.treatment, bodyPart: d.bodyPart, hasClassEvents: evs.length > 0,
      shockNotCounted: before.s37.includes("ELECTRIC_SHOCK") && !shockCounts(before.shockSource) })) {
      return { error: "There's nothing to check on this report.", status: 409 };
    }
    const treatment = p.kind === "CHECKED" ? before.treatment : p.treatment ?? before.treatment;
    const shockSource = p.kind === "CHECKED" ? before.shockSource : p.shockSource;
    const law = classifyIncident(p.kind === "CHECKED" ? { treatment, s36: before.s36, s37: before.s37, shockSource } : { treatment, s36: p.s36, s37: p.s37, shockSource });
    if (p.kind === "RECLASS" && law.cls !== "NOTIFIABLE" && !(isOwner(who.email) || who.role === "DIRECTOR")) {
      const reg = await prisma.incidentRegulatorEvent.findMany({ where: { incidentId: id }, select: { kind: true, yes: true } });
      if (reg.some(safeworkInvolved)) return { error: DOWNGRADE_DENIED, status: 403 };
    }
    let made: { id: string };
    try {
      made = await prisma.incidentClassEvent.create({
        data: {
          incidentId: id, kind: p.kind, treatment, s36Items: JSON.stringify(law.s36), s37Items: JSON.stringify(law.s37), lawClass: law.cls, lawReasons: JSON.stringify(law.reasons),
          shockSource: law.s37.includes("ELECTRIC_SHOCK") ? shockSource : null,
          reason: p.reason, byUserId: who.id, byName: who.name.slice(0, 80),
        },
        select: { id: true },
      });
    } catch (err) {
      throw scrubbedError("Saving a class change", err);
    }
    // "Once": only the first time the report becomes notifiable (never if it was sent notifiable or changed to it before).
    const wasEver = (d.form && d.lawClass === "NOTIFIABLE") || evs.some((e) => e.kind === "RECLASS" && e.lawClass === "NOTIFIABLE");
    return { classEventId: made.id, kind: law.cls === "NOTIFIABLE" ? "NOTIFIABLE" : "MINOR", alert: p.kind === "RECLASS" && law.cls === "NOTIFIABLE" && !wasEver };
  });
  if ("error" in out) return out;
  if (out.alert) void alertReclassified(id).catch((e) => console.error("incident reclass alert", e instanceof Error ? e.message : "failed"));
  return { classEventId: out.classEventId, kind: out.kind };
}
// The notifiable push for a report that has just been changed to NOTIFIABLE - the same recipients and words as at Send
// (the class in force). Nothing when SITE_DOCS or INCIDENT_NOTIFIABLE_ALERTS is off, or no message can be made.
export async function alertReclassified(id: string): Promise<number> {
  if (!siteDocsOn() || !notifiableAlertsOn()) return 0;
  const d = await prisma.incidentReport.findUnique({ where: { id }, select: ROW });
  if (!d) return 0;
  const e = effectiveClass(d, (await classEventsOf([id])).get(id) ?? []);
  if (e.kind !== "NOTIFIABLE") return 0;
  return (await pushNotifiable({ id: d.id, number: d.number, projectName: d.projectName, reasons: e.reasons, s37: e.counted })) ?? 0;
}
// IL-005: the stored "Injured?" keys -> names (people[i] / the i-th line of others). null when the report has none.
export function injuredNames(keys: string | null, people: { name: string }[], others: string | null): string[] | null {
  if (keys === null) return null;
  const lines = otherLines(others);
  return jsonList(keys).map((k) => (/^P\d+$/.test(k) ? people[Number(k.slice(1))]?.name : /^O\d+$/.test(k) ? lines[Number(k.slice(1))] : undefined))
    .map((n) => (n ? linkLabel(n, "") : "")).filter(Boolean);
}
const SYD_DATE = new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney", day: "numeric", month: "short", year: "numeric" });
const sydneyDate = (d: Date) => SYD_DATE.format(d);
// One entry in a notifiable report's regulator-notification record (append-only), one at a time. The report itself is
// never touched. A report that isn't notifiable has no such record (409).
// IL-006 (Ilies approved 9 Dec 2026): basedOn (optional) = the current entry of that kind the page showed (its id, or
// null for none) - another save since -> 409 "This just changed"; a time no earlier than an hour before the incident
// and no later than 10 minutes from now (Sydney); at most 50 entries a login a Sydney day (429).
export const REGULATOR_DAY_CAP = 50;
export const JUST_CHANGED = "This just changed - look at it again, then save.";
export async function addRegulatorEvent(id: string, who: { id: string; name: string }, body: Record<string, unknown>, now = new Date()): Promise<{ regulator: RegulatorEntryDTO } | Fail> {
  if (typeof id !== "string" || !ID.test(id)) return { error: "not found", status: 404 };
  const p = parseRegulator(body, now, fromSydneyLocal);
  if ("error" in p) return { error: p.error, status: 400 };
  return serial(async () => {
    const d = await prisma.incidentReport.findUnique({ where: { id }, select: ROW });
    if (!d) return { error: "not found", status: 404 };
    if (!showsNotifiable(effectiveClass(d, (await classEventsOf([id])).get(id) ?? []), d)) return { error: "This report isn't notifiable - it's handled in-house, so there's no SafeWork record.", status: 409 };
    if (p.happenedAt && p.happenedAt.getTime() < d.occurredAt.getTime() - 3600_000) return { error: "That's before the incident happened - check the date and time.", status: 400 };
    if (body.basedOn !== undefined) {
      const cur = await prisma.incidentRegulatorEvent.findFirst({ where: { incidentId: id, kind: p.kind }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { id: true } });
      if ((cur?.id ?? null) !== body.basedOn) return { error: JUST_CHANGED, status: 409 };
    }
    const dayStart = fromSydneyLocal(`${sydneyDay(now)}T00:00`) ?? new Date(now.getTime() - 24 * 3600_000);
    if ((await prisma.incidentRegulatorEvent.count({ where: { byUserId: who.id, createdAt: { gte: dayStart } } })) >= REGULATOR_DAY_CAP) {
      return { error: "That's a lot of SafeWork record entries today - try again tomorrow, or call the office.", status: 429 };
    }
    try {
      const e = await prisma.incidentRegulatorEvent.create({
        data: { incidentId: id, kind: p.kind, happenedAt: p.happenedAt, text: p.text, yes: p.yes, byUserId: who.id, byName: who.name.slice(0, 80) },
      });
      return { regulator: regulatorEntry(e) };
    } catch (err) {
      throw scrubbedError("Saving a SafeWork record entry", err);
    }
  });
}
// A follow-up note (append-only), one at a time; the report itself is never touched.
export async function addIncidentEvent(id: string, who: { id: string; name: string }, body: Record<string, unknown>): Promise<{ status: IncidentStatus } | Fail> {
  if (typeof id !== "string" || !ID.test(id)) return { error: "not found", status: 404 };
  return serial(async () => {
    const d = await prisma.incidentReport.findUnique({ where: { id }, select: { id: true } });
    if (!d) return { error: "not found", status: 404 };
    const current = incidentStatus(await prisma.incidentEvent.findMany({ where: { incidentId: id }, select: { id: true, status: true, createdAt: true } }));
    const e = incidentEvent(current, body);
    if ("error" in e) return { error: e.error, status: body.from !== undefined && body.from !== current ? 409 : 400 };
    // SD-012 (Ilies approved 26 Nov 2026): a failed save never carries the typed note into a log - the code only.
    try {
      await prisma.incidentEvent.create({ data: { incidentId: id, kind: e.kind, status: e.status, note: e.note, byUserId: who.id, byName: who.name.slice(0, 80) } });
    } catch (err) {
      throw scrubbedError("Saving a follow-up note", err);
    }
    return { status: e.status };
  });
}
export async function incidentSignature(id: string): Promise<Buffer | null> {
  if (!ID.test(id)) return null;
  const s = await prisma.incidentSignature.findUnique({ where: { incidentId: id }, select: { png: true } });
  return s ? Buffer.from(s.png) : null;
}
export async function incidentHasPhoto(id: string, mediaId: string): Promise<boolean> {
  if (!ID.test(id) || !ID.test(mediaId)) return false;
  const d = await prisma.incidentReport.findUnique({ where: { id }, select: { photoIds: true } });
  return !!d && jsonList(d.photoIds).includes(mediaId);
}
// Is this upload already on a sent report? (Then the link can't read it back.)
export async function photoOnAReport(mediaId: string): Promise<boolean> {
  return (await prisma.incidentReport.count({ where: { photoIds: { contains: `"${mediaId}"` } } })) > 0;
}
