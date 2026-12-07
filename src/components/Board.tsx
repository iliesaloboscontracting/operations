"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DragResourcePayload,
  JobDTO,
  ProjectDTO,
  ResourceDTO,
  StartAlertDTO,
} from "@/lib/types";
import {
  columnFor,
  isLabourHire,
  isOfficeStaff,
  isQuickLabourHire,
  localISODate,
  NEW_LABOUR_HIRE,
  QUICK_LABOUR_HIRE_NAME,
  nextQuickLabourHireNumber,
} from "@/lib/resource";
import DateTabs from "./DateTabs";
import ResourceSidebar from "./ResourceSidebar";
import { TicketFlagsProvider } from "./compliance/TicketFlags";
import { SwmsFlagsProvider } from "./siteDocs/SwmsFlags";
import { FaultFlagsProvider } from "./faults/FaultFlags";
import JobGridHeader from "./JobGridHeader";
import JobRow from "./JobRow";
import JobFormModal from "./JobFormModal";
import CommandAssistant from "./CommandAssistant";
import UpcomingAlerts from "./UpcomingAlerts";
import PrestartToday from "./faults/PrestartToday";
import NeedsAttentionCard from "./findings/NeedsAttentionCard";
import { useAuth } from "./AuthProvider";
import CoordinatorProjectForm, { type CoordinatorProject } from "./board/CoordinatorProjectForm";
import { addDays } from "@/lib/dates";
import { buildDaySheet, DaySheetJob } from "@/lib/daySheet";
import DaySheetModal from "./DaySheetModal";
import { apiFetch, serverErrorMessage } from "@/lib/apiFetch";
import { Building2, CalendarClock, Download, Eraser, HardHat, Plus, Users } from "lucide-react";
import StatTile from "./StatTile";
import { saveWithDateCheck } from "@/lib/dateCheckPrompt";
import { nightOnly } from "@/lib/shiftTimes";
import { SentBanner, useBoardGuard } from "./board/BoardGuard";
import { DraftWaitingBanner, useDraftWaiting } from "./boardDraft/DraftWaiting";
import { isOwner } from "@/lib/owner";
import { boardPlaceholder, PROJECT_STATUS_LABEL } from "@/lib/projectLists";
import AttachToProject from "./board/AttachToProject";
import { BoardSummaryProvider, BoardSummaryRow, useBoardSummary, type SectionKey } from "./board/BoardSummary";

const BOARD_DATE_KEY = "board.selectedDate";

export default function Board() {
  const [selectedDate, setSelectedDate] = useState(localISODate());
  // False until the day to open on has been read from the address bar /
  // session storage - saving it back before then would overwrite it with today.
  const [dateRestored, setDateRestored] = useState(false);

  // Deep link from the Calendar / alerts: /command?date=YYYY-MM-DD
  useEffect(() => {
    setDateRestored(true);
    const d = new URLSearchParams(window.location.search).get("date");
    if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) {
      setSelectedDate(d);
      return;
    }
    // Opened from the menu (no ?date): go back to the day last chosen, but
    // only if it was chosen today - a new working day starts on today.
    try {
      const saved = JSON.parse(sessionStorage.getItem(BOARD_DATE_KEY) ?? "null");
      if (saved?.chosenOn === localISODate() && /^\d{4}-\d{2}-\d{2}$/.test(saved.date)) {
        setSelectedDate(saved.date);
      }
    } catch {
      // storage unavailable - just open on today
    }
  }, []);
  // Keep the chosen day in the address bar (refresh / back button) and in
  // session storage (menu link), so leaving the page doesn't jump to today.
  useEffect(() => {
    if (!dateRestored) return;
    try {
      sessionStorage.setItem(BOARD_DATE_KEY, JSON.stringify({ date: selectedDate, chosenOn: localISODate() }));
    } catch {
      // storage unavailable - the address bar still carries the date
    }
    const url = new URL(window.location.href);
    if (url.searchParams.get("date") === selectedDate) return;
    url.searchParams.set("date", selectedDate);
    window.history.replaceState(window.history.state, "", url);
  }, [selectedDate, dateRestored]);
  const [jobs, setJobs] = useState<JobDTO[]>([]);
  // The board's allocations as one string - the SWMS "not signed" marks reload when someone is put on or taken off a job.
  const swmsFlagKey = useMemo(() => jobs.flatMap((j) => j.assignments.map((a) => `${j.id}:${a.resourceId}`)).join(","), [jobs]);
  const [resources, setResources] = useState<ResourceDTO[]>([]);
  const [projects, setProjects] = useState<ProjectDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<JobDTO | "new" | null>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  // Pre-fill for "+ New job" when opened from an alert for a project with no job yet.
  const [newJobPrefill, setNewJobPrefill] = useState<{ projectId: string; title: string } | null>(null);
  // True only when "new job" was opened by clicking a project's own row in the
  // Inactive/stood-down section (a placeholder standing in for the project
  // itself, not a real job) - see the onEdit handler below and JobFormModal.
  const [fromInactiveProject, setFromInactiveProject] = useState(false);

  function selectAlert(a: StartAlertDTO) {
    setSelectedDate(a.startDate);
    if (a.noJobYet) {
      setNewJobPrefill({ projectId: a.projectId, title: a.name });
      setFromInactiveProject(false);
      setEditing("new");
    }
  }

  // Only the newest jobs request may update state, so a slow response for a
  // previously selected date can't overwrite the current one.
  const jobsReq = useRef(0);
  const loadJobs = useCallback(async () => {
    const req = ++jobsReq.current;
    const res = await apiFetch(`/api/jobs?date=${selectedDate}`);
    if (!res.ok) return;
    const data = await res.json();
    if (req === jobsReq.current) setJobs(data);
  }, [selectedDate]);

  // Office staff are in the Personnel register only so projects can link an
  // office contact - they're never allocated to a site, so they stay out of
  // the pool (and out of the voice assistant's matches) entirely.
  const loadResources = useCallback(async () => {
    const res = await apiFetch(`/api/resources`);
    if (res.ok) setResources((await res.json()).filter((r: ResourceDTO) => !isOfficeStaff(r)));
  }, []);

  const projectsReq = useRef(0);
  const loadProjects = useCallback(async () => {
    const req = ++projectsReq.current;
    const res = await apiFetch(`/api/projects?date=${selectedDate}`);
    if (!res.ok) return;
    const data = await res.json();
    if (req === projectsReq.current) setProjects(data);
  }, [selectedDate]);

  useEffect(() => {
    setLoading(true);
    Promise.all([loadJobs(), loadResources(), loadProjects()]).finally(() =>
      setLoading(false)
    );
  }, [loadJobs, loadResources, loadProjects]);

  function fail(text: string) {
    setMessage({ text, error: true });
  }

  // Allocation guard (2 Nov 2026): "did you mean another day?" before the first change to a day and before its sheet
  // goes out, plus when the day's sheet last went out and what's changed since.
  const boardGuard = useBoardGuard(selectedDate, setSelectedDate, (text) => setMessage({ text }));
  const refresh = () => Promise.all([loadJobs(), loadResources(), boardGuard.refreshSent()]);

  // Viewers can look but not change anything (the server enforces this too).
  // The coordinator (Alex) changes the live board too (Ilies, 6 Dec 2026: "Yes, Alex, live board") - canEditBoard. What
  // stays Manager+ keeps canEdit: Export / the day sheet, attach / merge, the flags and cards, the board assistant.
  const { canEdit, canEditBoard, coordinatorOnly, user } = useAuth();
  // His project form (6 Dec 2026): "new" or the project being changed; after a new one, the new-job form opens on it.
  const [projectForm, setProjectForm] = useState<"new" | CoordinatorProject | null>(null);
  // Board drafts (Ilies, 2 Dec 2026): the coordinator's draft for this day, waiting for the owner - a banner, and a
  // warning before the owner sends the day's sheet. Other Managers / Admins export as before.
  // BD-009 (3 Dec 2026): the owner and every Admin / Manager login see that Alex's draft is waiting (only the owner decides).
  const draftWaiting = useDraftWaiting(selectedDate, isOwner(user?.email), user?.role === "ADMIN" || user?.role === "MANAGER");
  function viewOnly() {
    if (canEditBoard) return false;
    fail("You have view-only access, so you can't change the board.");
    return true;
  }
  // Every change on the board goes through here first: view-only, then the day check.
  async function cantChange() {
    if (viewOnly()) return true;
    return !(await boardGuard.confirmEdit());
  }

  // A placeholder row has no real job yet - dragging someone onto it creates
  // today's job for that project first (same defaults as "+ New job" would use),
  // then assigns onto the job that comes back.
  async function materialize(projectId: string): Promise<string | null> {
    const project = projects.find((p) => p.id === projectId);
    if (!project) {
      fail("Couldn't find that project.");
      return null;
    }
    const res = await saveWithDateCheck((dateCheckNote) =>
      fetch("/api/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          title: project.name,
          client: project.client,
          // The job number is the project's; the coordinator never sends one (CL-003, 6 Dec 2026).
          ...(coordinatorOnly ? {} : { siteCode: project.jobNo }),
          date: selectedDate,
          // Night-only projects (e.g. Coles, Mt Hutton) go on as a night shift with
          // their night hours (24 Oct 2026 - they were landing as blank day shifts).
          shift: nightOnly(project) ? "NIGHT" : "DAY",
          startTime: nightOnly(project) ? project.nightStart : project.dayStart,
          endTime: nightOnly(project) ? project.nightEnd : project.dayEnd,
          status: "ACTIVE",
          dateCheckNote,
        }),
      })
    );
    if (!res.ok) {
      fail(await serverErrorMessage(res, "Couldn't create today's job for that project."));
      return null;
    }
    const created = await res.json();
    return created.id as string;
  }

  async function handleAssign(jobId: string, payload: DragResourcePayload) {
    if (await cantChange()) return;
    setMessage(null);
    let realJobId = jobId;
    if (jobId.startsWith("virtual:")) {
      const id = await materialize(jobId.slice("virtual:".length));
      if (!id) return;
      realJobId = id;
    }
    // Dragged from the Yard's "Labour hire" box: make a new tile for this drop.
    let resourceId = payload.resourceId;
    if (resourceId === NEW_LABOUR_HIRE) {
      // Numbers already on this day's board (any job, either shift).
      const onDay = (r: ResourceDTO) => (r.assignments ?? []).some((a) => a.job.date.slice(0, 10) === selectedDate);
      const used = resources.filter((r) => isQuickLabourHire(r) && onDay(r)).map((r) => Number(QUICK_LABOUR_HIRE_NAME.exec(r.name)![1]));
      const name = `Labour hire ${nextQuickLabourHireNumber(used)}`;
      // Reuse a spare tile with that number from another day, else make one.
      const spare = resources.find((r) => isQuickLabourHire(r) && r.name.toLowerCase() === name.toLowerCase() && !onDay(r));
      if (spare) {
        resourceId = spare.id;
      } else {
        const created = await fetch("/api/resources", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, type: "HIRE", category: "LABOUR", ownership: "HIRED" }),
        });
        if (!created.ok) return fail(await serverErrorMessage(created, "Couldn't add a labour hire tile. Try again."));
        resourceId = (await created.json()).id;
      }
    }
    const send = (extra: Record<string, string> = {}) =>
      payload.assignmentId
        ? fetch(`/api/assignments/${payload.assignmentId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ jobId: realJobId, ...extra }),
          })
        : fetch("/api/assignments", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ jobId: realJobId, resourceId, ...extra }),
          });
    let res = await send();
    // Days-a-week limit (12 Nov 2026): refused with the reason in red; an Admin may go over it with a reason (kept).
    if (res.status === 409) {
      const j = (await res.clone().json().catch(() => null)) as { error?: string; code?: string; canOverride?: boolean } | null;
      if (j?.code === "DAY_LIMIT") {
        if (!j.canOverride) return fail(j.error ?? "Over this person's days-a-week limit.");
        const reason = window.prompt(`${j.error}

As an Admin you can go over the limit. Why? (kept on record) - or Cancel to leave it.`);
        if (!reason || !reason.trim()) return fail(j.error ?? "Over this person's days-a-week limit.");
        res = await send({ overrideReason: reason.trim() });
      }
    }
    if (!res.ok) return fail(await serverErrorMessage(res, "Couldn't assign that resource. Try again."));
    await refresh();
  }

  async function handleRoleChange(assignmentId: string, role: string) {
    if (await cantChange()) return;
    setMessage(null);
    const res = await fetch(`/api/assignments/${assignmentId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role: role || null }),
    });
    if (!res.ok) return fail(await serverErrorMessage(res, "Couldn't update role. Try again."));
    await Promise.all([loadJobs(), boardGuard.refreshSent()]);
  }

  async function handleRemove(assignmentId: string) {
    if (await cantChange()) return;
    setMessage(null);
    const res = await fetch(`/api/assignments/${assignmentId}`, { method: "DELETE" });
    if (!res.ok) return fail(await serverErrorMessage(res, "Couldn't remove that assignment. Try again."));
    // A quick labour hire tile only exists for the job it was dropped on, so
    // once it's on no job at all it's retired (soft delete - history kept)
    // rather than left sitting in the Yard.
    const r = resources.find((x) => (x.assignments ?? []).some((a) => a.id === assignmentId));
    // The coordinator never archives a register item (6 Dec 2026) - his spare tile stays in the Yard and is reused.
    if (!coordinatorOnly && r && isQuickLabourHire(r) && (r.assignments ?? []).every((a) => a.id === assignmentId)) {
      await fetch(`/api/resources/${r.id}`, { method: "DELETE" });
    }
    await refresh();
  }

  async function copyFromYesterday() {
    if (await cantChange()) return;
    setMessage(null);
    const res = await fetch("/api/jobs/copy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ from: addDays(selectedDate, -1), to: selectedDate }),
    });
    if (!res.ok) return fail(await serverErrorMessage(res, "Couldn't copy yesterday's plan."));
    const { copied, merged, skipped = [], offHired = [], dayLimit = [], note } = (await res.json()) as { copied: number; merged: number; skipped?: { name: string; on: string }[]; offHired?: string[]; dayLimit?: string[]; note?: string };
    const parts = [];
    if (copied) parts.push(`copied ${copied} job${copied > 1 ? "s" : ""}`);
    if (merged) parts.push(`filled in crew on ${merged} existing job${merged > 1 ? "s" : ""}`);
    // Already booked on another job that day - left where they are, not doubled.
    if (skipped.length) parts.push(`skipped ${skipped.map((s) => `${s.name} (already on ${s.on})`).join(", ")}`);
    if (offHired.length) parts.push(`left off ${offHired.join(", ")} (off-hired)`);
    // Days-a-week limit (12 Nov 2026): "Darnell not copied to Fri 13 – 3-day limit" - shown in red so it's seen.
    if (dayLimit.length) parts.push(dayLimit.join(", "));
    setMessage({
      // The coordinator's copy leaves a completed job alone and says so (CL-010, 7 Dec 2026).
      text: (parts.length ? `Yesterday: ${parts.join(", ")}.` : "Nothing new to copy from yesterday.") + (note ? ` ${note}` : ""),
      error: dayLimit.length > 0 || undefined,
    });
    await refresh();
  }

  async function clearBoard() {
    if (viewOnly()) return;
    const totalAssigned = jobs.reduce((n, j) => n + j.assignments.length, 0);
    const totalBriefs = jobs.reduce((n, j) => n + (j.dayBrief ? 1 : 0), 0);
    if (totalAssigned === 0 && totalBriefs === 0) return;
    if (!(await boardGuard.confirmEdit())) return;
    const parts = [];
    if (totalAssigned > 0) parts.push(`${totalAssigned} allocation${totalAssigned > 1 ? "s" : ""}`);
    if (totalBriefs > 0) parts.push(`${totalBriefs} day brief${totalBriefs > 1 ? "s" : ""}`);
    if (
      !confirm(
        `Clear the board for ${selectedDate}? This unassigns everyone and everything from every job on this day and wipes each job's day brief (${parts.join(
          " and "
        )}). Jobs themselves aren't deleted, and this can't be undone.`
      )
    )
      return;
    setMessage(null);
    const res = await fetch("/api/jobs/clear", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ date: selectedDate }),
    });
    if (!res.ok) return fail(await serverErrorMessage(res, "Couldn't clear the board. Try again."));
    const { cleared, briefsCleared, note } = (await res.json()) as { cleared: number; briefsCleared: number; note?: string };
    setMessage({
      text: `Cleared ${cleared} allocation${cleared === 1 ? "" : "s"} and ${briefsCleared} day brief${
        briefsCleared === 1 ? "" : "s"
      } from the board.${note ? ` ${note}` : ""}`, // the coordinator: what was left (a completed job, the office's briefs)
    });
    await refresh();
  }

  // ---- derived: every active / stood-down project gets a row, even before its
  // job for the day exists - a placeholder ("virtual") row stands in until
  // then, so a project never just vanishes off the board. The rule is
  // boardPlaceholder() (lib/projectLists.ts): an Active project from its start
  // date on (Ilies, 18 Oct 2026); a stood-down one always, in the Stand down
  // list, with "Starts <date>" while its start is still ahead (18 Nov 2026).
  // A real job entered for any day still shows as normal. ----------------------
  const boardRows = useMemo(() => {
    const hasJobToday = new Set(jobs.map((j) => j.projectId).filter((id): id is string => !!id));
    const placeholders: JobDTO[] = projects
      .flatMap((p) => {
        const row = hasJobToday.has(p.id) ? null : boardPlaceholder(p, selectedDate);
        return row ? [{ p, startsOn: row.startsOn }] : [];
      })
      .map(({ p, startsOn }) => ({
        id: `virtual:${p.id}`,
        projectId: p.id,
        title: p.name,
        client: p.client,
        siteCode: p.jobNo,
        siteAddress: p.address,
        date: selectedDate,
        shift: "DAY",
        startTime: p.dayStart,
        endTime: p.dayEnd,
        status: p.status,
        dayBrief: null,
        colorTag: "orange",
        notRunning: p.status !== "ACTIVE",
        sortOrder: 999,
        assignments: [],
        regional: !!p.regional,
        projectStatus: p.status,
        virtual: true,
        startsOn,
      }));
    return [...jobs, ...placeholders];
  }, [jobs, projects, selectedDate]);

  // ---- derived: conflicts + column totals -------------------------------
  const running = useMemo(() => boardRows.filter((j) => !j.notRunning), [boardRows]);
  const notRunning = useMemo(() => boardRows.filter((j) => j.notRunning), [boardRows]);

  // how many running jobs each resource is on, per shift
  const shiftCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const j of running)
      for (const a of j.assignments) {
        const k = `${a.resourceId}|${j.shift}`;
        m.set(k, (m.get(k) ?? 0) + 1);
      }
    return m;
  }, [running]);

  function conflictsFor(job: JobDTO) {
    const out: Record<string, number> = {};
    if (job.notRunning) return out;
    for (const a of job.assignments) {
      const n = (shiftCounts.get(`${a.resourceId}|${job.shift}`) ?? 1) - 1;
      if (n > 0) out[a.resourceId] = n;
    }
    return out;
  }

  const totals = useMemo(() => {
    const t = { crew: [0, 0], plant: [0, 0], hire: [0, 0] } as Record<
      "crew" | "plant" | "hire",
      [number, number]
    >;
    // Quick labour hire tiles aren't part of the pool; they count only where
    // they've been placed (on both sides of "placed / available").
    for (const r of resources) if (!isQuickLabourHire(r)) t[columnFor(r)][1]++;
    const seen = new Set<string>();
    for (const j of running)
      for (const a of j.assignments) {
        if (seen.has(a.resourceId)) continue;
        seen.add(a.resourceId);
        t[columnFor(a.resource)][0]++;
        if (isQuickLabourHire(a.resource)) t[columnFor(a.resource)][1]++;
      }
    return t;
  }, [resources, running]);

  // ---- derived: the day's figures bar (moved here from Projects, Ilies 18 Oct
  // 2026) - everything is for the date being viewed, not just today. The Yard
  // isn't a site, so it's left out of the site counts.
  const dayFigures = useMemo(() => {
    const sites = running.filter((j) => j.title.trim().toLowerCase() !== "yard");
    const weekEnd = addDays(selectedDate, 7);
    return {
      sites: sites.length,
      startingSoon: projects.filter(
        (p) => p.status === "ACTIVE" && !!p.startDate && p.startDate > selectedDate && p.startDate <= weekEnd
      ).length,
      crewDeployed: totals.crew[0],
      // Labour hire people among those deployed (each person counted once).
      labourHire: new Set(
        running.flatMap((j) => j.assignments.filter((a) => isLabourHire(a.resource)).map((a) => a.resourceId))
      ).size,
    };
  }, [running, projects, selectedDate, totals]);

  const [daySheet, setDaySheet] = useState<
    { subject: string; body: string; scopeJobs: { id: string; title: string; projectId: string }[] } | null
  >(null);
  async function openDaySheet() {
    if (!draftWaiting.confirmSend()) return;
    if (!(await boardGuard.confirmSend())) return;
    // Narrow to only the fields the day sheet is allowed to use - this goes
    // straight to the whole crew, so a pay rate/cost field simply isn't
    // reachable here even if JobDTO/ResourceDTO carry one for this viewer.
    const safeJobs: DaySheetJob[] = jobs.map((j) => ({
      title: j.title,
      client: j.client,
      siteAddress: j.siteAddress,
      startTime: j.startTime,
      endTime: j.endTime,
      shift: j.shift,
      notRunning: j.notRunning,
      dayBrief: j.dayBrief,
      assignments: j.assignments.map((a) => ({
        role: a.role,
        resource: {
          name: a.resource.name,
          type: a.resource.type,
          category: a.resource.category,
          identifier: a.resource.identifier,
          agency: a.resource.agency,
        },
      })),
    }));
    // One scope-of-works PDF per running job, offered alongside the draft so
    // they can be pulled into Downloads and dragged into the Outlook window
    // "Open in email" hands off to - mailto: links can't carry attachments.
    const scopeJobs = jobs
      .filter((j) => !j.notRunning && j.projectId)
      .map((j) => ({ id: j.id, title: j.title, projectId: j.projectId as string }));
    setDaySheet({ ...buildDaySheet(safeJobs, selectedDate), scopeJobs });
  }

  // Keep forever (10 Nov 2026): Cancel, never delete - the job is kept with the reason; it just leaves the board.
  async function cancelJob(reason?: string) {
    const res = await fetch(`/api/jobs/${(editing as JobDTO).id}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: reason ?? "" }),
    });
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? "Couldn't cancel the job");
    setMessage({ text: "Job cancelled - it's kept, with the reason, and has left the board." });
    await refresh();
  }

  // A job with no project (18 Nov 2026): "Attach to project" - and a merge when that project already has its job.
  const [attaching, setAttaching] = useState<JobDTO | null>(null);

  // Slim board header (Ilies, 27 Nov 2026): on a laptop-sized window the figures and the three cards fold into one
  // summary row (board/BoardSummary.tsx); on a big window nothing changes.
  const slim = useBoardSummary();
  const c = slim.compact;
  const summaries = useMemo(
    () => ({
      ...slim.summaries,
      figures: {
        parts: [
          { text: `${dayFigures.sites} site${dayFigures.sites === 1 ? "" : "s"}` },
          { text: `${dayFigures.startingSoon} starting in 7 days` },
          { text: `${dayFigures.crewDeployed} crew` },
          { text: `${dayFigures.labourHire} labour hire` },
        ],
      },
    }),
    [slim.summaries, dayFigures]
  );
  // A card's wrapper: as before on a big window; on a laptop window hidden until its part of the row is opened.
  const sectionCls = (k: SectionKey) => (!c ? "mt-3 empty:hidden" : slim.isOpen(k) ? "mt-2 empty:hidden" : "hidden");

  const rowProps = {
    onAssign: handleAssign,
    onRoleChange: handleRoleChange,
    onRemove: handleRemove,
    onAttach: canEdit
      ? async (j: JobDTO) => {
          if (!(await boardGuard.confirmEdit())) return;
          setAttaching(j);
        }
      : undefined,
    onEdit: async (j: JobDTO) => {
      if (!canEditBoard || !(await boardGuard.confirmEdit())) return;
      if (j.virtual) {
        setNewJobPrefill({ projectId: j.projectId!, title: j.title });
        setFromInactiveProject(true);
        setEditing("new");
      } else {
        setFromInactiveProject(false);
        setEditing(j);
      }
    },
  };

  return (
    // Expired-ticket flags (stage 5): Managers and Admins only, information only.
    <TicketFlagsProvider enabled={canEdit}>
    {/* Open vehicle & plant faults (pre-start checks, 8 Nov 2026): the same, information only. */}
    <FaultFlagsProvider enabled={canEdit}>
    {/* SWMS not signed (8 Dec 2026): people on a site who haven't signed its current SWMS - information only. */}
    <SwmsFlagsProvider enabled={canEditBoard} date={selectedDate} refresh={swmsFlagKey}>
    <div className="flex h-full flex-col">
      <BoardSummaryProvider value={slim.ctx}>
      <header className={`border-b border-edge px-4 lg:px-6 ${c ? "py-2" : "py-4"}`}>
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1
              className={`font-semibold tracking-tight text-gray-100 ${c ? "text-lg" : "text-2xl"}`}
              title={c ? "Every active site, one to a row. Drag to assign or move; it saves on drop." : undefined}
            >
              Allocations
            </h1>
            {!c && (
              <p className="mt-0.5 text-xs text-gray-500">
                Every active site, one to a row. Drag to assign or move; it saves on drop.
              </p>
            )}
          </div>
          <div className="flex gap-2">
            {/* The day sheet stays Manager+ (the coordinator never sends it - Board drafts, 2 Dec 2026). */}
            {!coordinatorOnly && <button
              onClick={openDaySheet}
              title="Generate the labour, site & truck allocations message for this day"
              className="flex items-center gap-1.5 rounded-lg border border-edge px-3.5 py-2 text-sm font-medium text-gray-300 hover:bg-panel2"
            >
              <Download size={15} />
              Export
            </button>}
            {canEditBoard ? (
              <>
                <button
                  onClick={clearBoard}
                  title="Unassign everyone and everything, and clear every day brief, on this day"
                  className="flex items-center gap-1.5 rounded-lg border border-red-900/60 px-3.5 py-2 text-sm font-medium text-red-400 hover:bg-red-950/40"
                >
                  <Eraser size={15} />
                  Clear board
                </button>
                <button
                  onClick={copyFromYesterday}
                  className="flex items-center gap-1.5 rounded-lg border border-edge px-3.5 py-2 text-sm font-medium text-gray-300 hover:bg-panel2"
                >
                  <CalendarClock size={15} />
                  Copy yesterday
                </button>
                {coordinatorOnly && (
                  <button
                    onClick={() => setProjectForm("new")}
                    title="Add a project - name, client, address, status, start date and usual hours"
                    className="flex items-center gap-1.5 rounded-lg border border-edge px-3.5 py-2 text-sm font-medium text-gray-300 hover:bg-panel2"
                  >
                    <Plus size={15} />
                    New project
                  </button>
                )}
                <button
                  onClick={async () => {
                    if (!(await boardGuard.confirmEdit())) return;
                    setNewJobPrefill(null);
                    setFromInactiveProject(false);
                    setEditing("new");
                  }}
                  className="flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-2 text-sm font-medium text-white shadow-sm hover:bg-brand-500 active:scale-[0.98]"
                >
                  <Plus size={16} strokeWidth={2.5} />
                  New job
                </button>
              </>
            ) : (
              <span className="rounded-full bg-gray-700 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-gray-300">
                View only
              </span>
            )}
          </div>
        </div>
        <div className={`flex items-center gap-3 ${c ? "mt-2" : "mt-3"}`}>
          <DateTabs selected={selectedDate} onSelect={setSelectedDate} />
          <input
            type="date"
            value={selectedDate}
            onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
            title="Jump to any date"
            className="shrink-0 rounded-lg border border-edge bg-panel2 px-3 py-2 text-sm text-gray-200 focus:outline-none focus:ring-2 focus:ring-brand-500/40 focus:border-brand-500"
          />
        </div>
        {c && <BoardSummaryRow summaries={summaries} isOpen={slim.isOpen} toggle={slim.toggle} setAll={slim.save} />}
        <div id="board-section-figures" className={`grid grid-cols-2 gap-3 lg:grid-cols-4 ${!c ? "mt-3" : slim.isOpen("figures") ? "mt-2" : "hidden"}`}>
          <StatTile icon={Building2} value={dayFigures.sites} label="Sites running" />
          <StatTile icon={CalendarClock} value={dayFigures.startingSoon} label="Starting in the next 7 days" />
          <StatTile icon={Users} value={dayFigures.crewDeployed} label="Crew deployed" />
          <StatTile icon={HardHat} value={dayFigures.labourHire} label="Labour hire onsite" tone="labourHire" />
        </div>
        <div id="board-section-starts" className={sectionCls("starts")}>
          <UpcomingAlerts compact onSelect={selectAlert} />
        </div>
        {/* Pre-starts today (Ilies, 23 Nov 2026): Managers and Admins - the route refuses anyone else. Always today. */}
        <div id="board-section-prestarts" className={sectionCls("prestarts")}>
          <PrestartToday enabled={canEdit} />
        </div>
        {/* Needs attention (LCI Stage 1, Ilies 25 Nov 2026): the owner, Admins and Managers - the route refuses anyone else. */}
        {canEdit && (
          <div id="board-section-attention" className={sectionCls("attention")}>
            <NeedsAttentionCard variant="board" />
          </div>
        )}
        {/* No Site documents card here (Ilies, 26 Nov 2026: it pushed the allocations board out of reach, and "the
            documents should have never have been put here" - the office side lives in the Documents tab). */}
      </header>
      </BoardSummaryProvider>

      <SentBanner sent={boardGuard.sent} />
      <DraftWaitingBanner draft={draftWaiting.waiting} owner={draftWaiting.owner} />

      {message && (
        <div
          className={`px-4 py-1.5 text-xs ${
            message.error ? "bg-red-900/40 text-red-300" : "bg-emerald-900/30 text-emerald-300"
          }`}
        >
          {message.text}
        </div>
      )}

      <div className="flex flex-1 overflow-hidden">
        <ResourceSidebar
          resources={resources}
          selectedDate={selectedDate}
          onUnassign={handleRemove}
          onResourcesChanged={loadResources}
        />

        <main className="flex-1 overflow-y-auto px-4 py-3">
          {loading ? (
            <div className="py-10 text-center text-sm text-gray-500">Loading...</div>
          ) : (
            <>
              <div className="overflow-hidden rounded-xl border border-edge shadow-soft">
                <JobGridHeader totals={totals} />
                {running.length === 0 && (
                  <div className="py-8 text-center text-sm text-gray-500">
                    No jobs for this date yet. Add one, or copy yesterday's plan.
                  </div>
                )}
                {running.map((job) => (
                  <JobRow key={job.id} job={job} conflicts={conflictsFor(job)} {...rowProps} />
                ))}
              </div>

              {notRunning.length > 0 && (
                <div className="mt-6">
                  <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">
                    {PROJECT_STATUS_LABEL.INACTIVE} &middot; {notRunning.length}
                  </div>
                  <div className="overflow-hidden rounded-xl border border-edge shadow-soft">
                    {notRunning.map((job) => (
                      <JobRow key={job.id} job={job} conflicts={{}} {...rowProps} />
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </main>
      </div>

      {editing && (
        <JobFormModal
          editing={editing}
          projects={projects}
          defaultDate={selectedDate}
          defaultProjectId={newJobPrefill?.projectId}
          defaultTitle={newJobPrefill?.title}
          fromInactiveProject={fromInactiveProject}
          onSaved={async (saved, { moved, completed }) => {
            if (completed) setMessage({ text: "Marked complete — moved to the Completed page." });
            else if (moved && saved) setMessage({ text: `Job moved to ${saved.date}.` });
            await refresh();
          }}
          onClose={() => {
            setEditing(null);
            setNewJobPrefill(null);
            setFromInactiveProject(false);
          }}
          onDelete={editing === "new" ? undefined : cancelJob}
          onProjectReactivated={() => { refresh(); }}
          onNewProject={coordinatorOnly ? () => { setEditing(null); setProjectForm("new"); } : undefined}
          onEditProject={coordinatorOnly ? (id) => {
            const p = projects.find((x) => x.id === id);
            if (!p) return;
            setEditing(null);
            setProjectForm({ id: p.id, name: p.name, client: p.client, address: p.address, status: p.status });
          } : undefined}
        />
      )}

      {projectForm && (
        <CoordinatorProjectForm
          project={projectForm === "new" ? null : projectForm}
          onSaved={async (saved) => {
            const adding = projectForm === "new";
            await Promise.all([loadProjects(), refresh()]);
            setMessage({ text: adding ? `Project "${saved.name}" added.` : `Project "${saved.name}" saved.` });
            if (adding) {
              setNewJobPrefill({ projectId: saved.id, title: saved.name });
              setFromInactiveProject(false);
              setEditing("new");
            }
          }}
          onClose={() => setProjectForm(null)}
        />
      )}

      {attaching && (
        <AttachToProject
          job={attaching}
          projects={projects}
          onDone={async (text) => {
            setAttaching(null);
            setMessage({ text });
            await refresh();
          }}
          onClose={() => setAttaching(null)}
        />
      )}

      {daySheet && (
        <DaySheetModal
          subject={daySheet.subject}
          body={daySheet.body}
          scopeJobs={daySheet.scopeJobs}
          onSent={boardGuard.recordSend}
          onClose={() => setDaySheet(null)}
        />
      )}

      {boardGuard.modal}

      {canEdit && <CommandAssistant resources={resources} boardRows={boardRows} onAssign={handleAssign} />}
    </div>
    </SwmsFlagsProvider>
    </FaultFlagsProvider>
    </TicketFlagsProvider>
  );
}
