import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser, guard } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { addEvent, officeView, yardSendMoneyError } from "@/lib/siteRequests";
import { PRIORITIES, type Priority } from "@/lib/requestTypes";
import { suggestInBackground, suggestReminder } from "@/lib/requestReminders";
import { notifyRequestUpdate } from "@/lib/requestAlerts";
import { audiencesFor, canActOnFindings } from "@/lib/findings/actions";
import { recordQueryDecision } from "@/lib/findings/queries";
import { QUERY_TYPE, STATUS_FOR_OFFICE } from "@/lib/requestTypes";
import { adminBlockedByYard, isWithYard, pullBackError, sendToYardError } from "@/lib/yard/rules";
import { notifyYard } from "@/lib/yard/alerts";
import { CHANGED, NO_ALLOCATION, applyYardAction, moveIfStill, moveWhere } from "@/lib/yard/store";
import { allocationEnded } from "@/lib/yard/collectStore";

// PATCH /api/requests/:id - Ilies deciding on a site request. Admin only:
// Alex (and any other Manager) can see requests but never decides on them.
//   SEEN                                        - opened (only moves SENT -> SEEN)
//   APPROVE { assigneeId, note?, priority?, neededBy? } - onto that person's to-do
//   MINE    { note? }                           - Ilies is doing it himself
//   ASK     { question }                        - back to the supervisor for more info
//   DECLINE { reason }
//   DONE    { outcome }                         - closed by Ilies
//   REOPEN                                      - a closed one back to "to decide"
// Reminders (23 Oct 2026), on open requests:
//   REMIND { remindAt, note? }                  - set / move Ilies's reminder
//   CLEAR_REMINDER
//   ACCEPT_SUGGESTION { alsoNeededBy? }         - take the AI's suggested reminder
//                                                 (and its new needed-by, if ticked)
//   DISMISS_SUGGESTION
//   SUGGEST                                     - ask the AI now
// Yard jobs (Ilies, 4 Nov 2026), site requests only - never directors & accounts items:
//   SEND_TO_YARD { note? }                      - onto the yard's list (from any open, non-yard status)
//   PULL_BACK { note? }                         - off the yard's list, back to "to decide" (SEEN)
//   COLLECTED                                   - picked up (only once the yard has it ready)
// While the yard has it, approve / mine / ask / done wait until it's pulled back
// (lib/yard/rules.ts); declining and reminders still work.
// Yard collections (30 Nov 2026): ON_THE_WAY (the owner's allocated collector picked it up) is open, but only reminders
// work on it - the collector closes it with Delivered (rules.ts adminBlockedByYard). Pulling back or declining a READY
// one that was allocated takes the allocation off too (recorded, and the person is told). One that was collected by an
// allocated person can't be reopened - its trail and photos stay as they are; a new request starts a new one.
const DECIDABLE = ["SENT", "SEEN", "NEEDS_INFO", "CANT_DO", "MINE", "TODO", "ACTIONING", "ANSWERED", "YARD", "READY", "ON_THE_WAY"];

export const PATCH = withErrorHandling(async (req: NextRequest, { params: paramsP }: { params: Promise<{ id: string }> }) => {
  const params = await paramsP;
  const denied = await guard("ADMIN");
  if (denied) return denied;
  const user = (await getCurrentUser())!;
  const r = await prisma.siteRequest.findUnique({ where: { id: params.id } });
  // Director-only actions and queries never reach an Admin without director access (Phase 2).
  if (!r || !audiencesFor(user).includes(r.audience)) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const body = await req.json().catch(() => ({}));
  // Queries (Phase 2): Ilies (or a director) closes them - done, a follow-up
  // question, or declined. They go to one person, so no approving or "mine".
  const isQuery = r.kind === QUERY_TYPE.kind;
  if (isQuery && !canActOnFindings(user)) return NextResponse.json({ error: "Only Iliesa or a director closes a query." }, { status: 403 });
  if (isQuery && (body.action === "APPROVE" || body.action === "MINE")) return bad("A query goes to one person - close it, ask a follow-up, or decline it.");
  const text = (x: unknown, max = 500) => (typeof x === "string" ? x.trim().slice(0, max) : "");
  const open = DECIDABLE.includes(r.status);
  const blocked = adminBlockedByYard(String(body.action), r.status);
  if (blocked) return bad(blocked);
  let data: Record<string, unknown>;
  let note: string | null = null;

  switch (body.action) {
    case "SEND_TO_YARD": {
      const err = sendToYardError(r) ?? yardSendMoneyError(r, text(body.note) || null); // YD-007
      if (err) return bad(err);
      // Off Alex's to-do (if it was there) and onto the yard's list; the note is for the yard.
      data = { status: "YARD", yardAt: new Date(), yardBy: user.name, assigneeId: null, assigneeName: null, officeNote: text(body.note) || r.officeNote, seenAt: r.seenAt ?? new Date() };
      note = text(body.note) || null;
      break;
    }
    case "PULL_BACK": {
      const err = pullBackError(r);
      if (err) return bad(err);
      data = { status: "SEEN", ...(r.collectedAt ? {} : NO_ALLOCATION) };
      note = text(body.note) || null;
      break;
    }
    case "COLLECTED": {
      const out = await applyYardAction(r, "COLLECTED", { by: user.name });
      if ("error" in out) return NextResponse.json({ error: out.error }, { status: out.status });
      return done(r.id);
    }
    case "SEEN":
      if (r.status !== "SENT") return done(r.id);
      data = { status: "SEEN", seenAt: new Date() };
      break;
    case "APPROVE": {
      if (!open) return bad("This one is closed - reopen it first.");
      const who = typeof body.assigneeId === "string"
        ? await prisma.resource.findUnique({ where: { id: body.assigneeId }, select: { id: true, name: true } })
        : null;
      if (!who) return bad("Pick who's doing it.");
      data = { status: "TODO", assigneeId: who.id, assigneeName: who.name, officeNote: text(body.note) || null, seenAt: r.seenAt ?? new Date(), outcome: null };
      if (body.priority !== undefined) {
        if (!PRIORITIES.includes(body.priority as Priority)) return bad("Pick a priority.");
        data.priority = body.priority;
      }
      if (body.neededBy) {
        const d = new Date(String(body.neededBy));
        if (Number.isNaN(d.getTime())) return bad("Pick a do-by time.");
        data.neededBy = d;
      }
      note = [`To ${who.name}`, text(body.note)].filter(Boolean).join(" - ");
      break;
    }
    case "MINE":
      if (!open) return bad("This one is closed - reopen it first.");
      data = { status: "MINE", assigneeId: null, assigneeName: null, officeNote: text(body.note) || r.officeNote, seenAt: r.seenAt ?? new Date() };
      note = text(body.note) || null;
      break;
    case "ASK": {
      if (!open) return bad("This one is closed - reopen it first.");
      const question = text(body.question, 300);
      if (question.length < 2) return bad("Type the question for the supervisor.");
      data = { status: "NEEDS_INFO", question, answer: null, seenAt: r.seenAt ?? new Date() };
      note = question;
      break;
    }
    case "DECLINE": {
      if (!open) return bad("This one is already closed.");
      const reason = text(body.reason, 300);
      if (reason.length < 2) return bad("Say why - the supervisor will see it.");
      data = { status: "DECLINED", declineReason: reason, seenAt: r.seenAt ?? new Date(), ...(r.collectedAt ? {} : NO_ALLOCATION) };
      note = reason;
      break;
    }
    case "DONE": {
      if (!open) return bad("This one is already closed.");
      const outcome = text(body.outcome);
      if (outcome.length < 2) return bad("Say what was done - the supervisor will see it.");
      data = { status: "DONE", outcome, doneAt: new Date() };
      note = outcome;
      break;
    }
    case "REMIND": {
      if (!open) return bad("This one is closed.");
      const at = new Date(String(body.remindAt ?? ""));
      if (Number.isNaN(at.getTime())) return bad("Pick when to be reminded.");
      if (at.getTime() < Date.now() - 60_000) return bad("That time has already passed.");
      data = { remindAt: at, remindNote: text(body.note, 120) || null, remindedAt: null };
      note = [whenSyd(at), text(body.note, 120)].filter(Boolean).join(" - ");
      break;
    }
    case "CLEAR_REMINDER":
      data = { remindAt: null, remindNote: null, remindedAt: null };
      break;
    case "ACCEPT_SUGGESTION": {
      if (!open) return bad("This one is closed.");
      const s = r.aiSuggestion ? (JSON.parse(r.aiSuggestion) as { remindAt: string; note: string; newNeededBy: string | null }) : null;
      if (!s) return bad("There's no suggestion to accept.");
      const at = new Date(s.remindAt);
      if (at.getTime() < Date.now() - 60_000) return bad("That suggested time has passed - set a new one.");
      data = { remindAt: at, remindNote: s.note || null, remindedAt: null, aiSuggestion: null };
      if (body.alsoNeededBy && s.newNeededBy) data.neededBy = new Date(s.newNeededBy);
      note = [`${whenSyd(at)} - ${s.note}`, body.alsoNeededBy && s.newNeededBy ? `needed by moved to ${whenSyd(new Date(s.newNeededBy))}` : ""].filter(Boolean).join("; ");
      break;
    }
    case "DISMISS_SUGGESTION":
      data = { aiSuggestion: null };
      break;
    case "SUGGEST": {
      if (!open) return bad("This one is closed.");
      const s = await suggestReminder(r.id).catch(() => null);
      if (!s) return bad("No suggestion this time - set the reminder yourself.");
      return done(r.id);
    }
    case "REOPEN":
      if (open) return bad("This one is still open.");
      if (r.collectedAt) return bad("This one was collected and delivered - its record stays as it is. Make a new request if more is needed.");
      data = { status: "SEEN", doneAt: null };
      break;
    default:
      return bad("Unknown action.");
  }
  // YD-003 (Ilies approved 4 Nov 2026): sending to / pulling back from the yard, and any decision on a
  // job the yard has (it may be marking it ready right now), only happen if the status is still the one
  // checked above - otherwise 409, nothing written, no alert.
  const conditional = body.action === "SEND_TO_YARD" || body.action === "PULL_BACK" || isWithYard(r.status);
  // YC-003 (Ilies approved 30 Nov 2026): pulling back / declining one the yard has takes any uncollected allocation
  // with it (above) and is conditional on the collector read too - an allocation crossing it gets 409 (reload), so
  // allocationEnded below always tells the right person.
  const takesAllocation = (body.action === "PULL_BACK" || body.action === "DECLINE") && isWithYard(r.status);
  const updated = takesAllocation
    ? await moveWhere(prisma, { id: r.id, status: r.status, collectorId: r.collectorId ?? null }, data)
    : conditional
    ? await moveIfStill(prisma, r.id, r.status, data)
    : await prisma.siteRequest.update({ where: { id: r.id }, data });
  if (!updated) return NextResponse.json({ error: CHANGED.error }, { status: CHANGED.status });
  if (body.action !== "DISMISS_SUGGESTION") await addEvent(r.id, EVENT_NAME[body.action] ?? body.action, user.name, note);
  // The yard hears about a new job, and about one taken off its list (pulled back, declined).
  // Yard collections (30 Nov 2026): an allocation the office just took away with it - recorded, and the person told.
  if (r.collectorId && !updated.collectorId) await allocationEnded(r, updated, user.name, body.action === "PULL_BACK" ? "pulled back by the office" : "declined");
  if (body.action === "SEND_TO_YARD") await notifyYard(updated, "NEW");
  else if (isWithYard(r.status) && !isWithYard(updated.status))
    await notifyYard(updated, body.action === "PULL_BACK" ? `Taken back by the office (${user.name})` : `Taken off the yard list - ${STATUS_FOR_OFFICE[updated.status] ?? updated.status}`);
  if (isQuery) {
    // Recorded on the finding; closing never changes any other record.
    await recordQueryDecision(r, body.action, note, user);
    if (body.action === "ASK") await notifyRequestUpdate(updated, "Follow-up question").catch(() => undefined);
  }
  // A decision with a note can change when things happen - re-read the thread.
  if (["APPROVE", "MINE", "ASK"].includes(body.action)) suggestInBackground(r.id);
  return done(r.id);
});

const bad = (error: string) => NextResponse.json({ error }, { status: 400 });
const EVENT_NAME: Record<string, string> = { REMIND: "REMINDER", ACCEPT_SUGGESTION: "REMINDER", CLEAR_REMINDER: "REMINDER_CLEARED", SEND_TO_YARD: "SENT_TO_YARD", PULL_BACK: "PULLED_BACK" };
const whenSyd = (d: Date) =>
  d.toLocaleString("en-AU", { timeZone: "Australia/Sydney", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
async function done(id: string) {
  const r = await prisma.siteRequest.findUnique({ where: { id }, include: { events: { orderBy: { at: "asc" } } } });
  return NextResponse.json({ request: officeView(r!) });
}
