"use client";

import { JobDTO, ProjectDTO } from "@/lib/types";
import { serverErrorMessage } from "@/lib/apiFetch";
import { saveWithDateCheck } from "@/lib/dateCheckPrompt";
import FormModal, { FieldDef } from "./FormModal";
import { CANCEL_REASONS } from "@/lib/jobs";
import HistoryButton from "./HistoryButton";
import { useProjectPatch } from "./ProjectBookingsPrompt";
import { PROJECT_STATUS_LABEL } from "@/lib/projectLists";
import { useAuth } from "./AuthProvider";

export interface SavedJobInfo {
  isNew: boolean;
  moved: boolean; // date changed on an existing job
  completed: boolean; // status just flipped to Completed
}

// Shared create/edit form for a job - the Command Centre's "+ New job" / "Edit job"
// and the Calendar's "+ Add job" both use this, so they stay in lockstep.
export default function JobFormModal({
  editing,
  projects,
  defaultDate,
  defaultProjectId,
  defaultTitle,
  fromInactiveProject,
  onSaved,
  onClose,
  onDelete,
  onProjectReactivated,
  onNewProject,
  onEditProject,
}: {
  editing: JobDTO | "new";
  projects: ProjectDTO[];
  defaultDate: string; // used when creating
  defaultProjectId?: string; // preselect a project when creating (e.g. from a Calendar row)
  defaultTitle?: string; // prefill the name when creating with no project picked
  // True only when this "new job" was opened by clicking a project's own
  // placeholder row in the Command Centre's Inactive/stood-down section (see
  // Board.tsx). There's no real job to create there - the row *is* the
  // project - so picking Completed must complete the project itself rather
  // than silently creating an orphaned already-completed job that leaves the
  // project (and its placeholder row) untouched. Not set for an ordinary "+
  // New job" / Calendar add, where creating a genuinely new job is the point.
  fromInactiveProject?: boolean;
  onSaved: (job: JobDTO | null, info: SavedJobInfo) => void | Promise<void>;
  onClose: () => void;
  onDelete?: (reason?: string) => Promise<void>;
  // A Completed project picked and set back to Active from the question - the page reloads its project list.
  onProjectReactivated?: (projectId: string) => void;
  // The coordinator (Ilies, 6 Dec 2026): "New project" / "Edit project" from the job form - the board opens its own
  // limited project form (components/board/CoordinatorProjectForm.tsx).
  onNewProject?: () => void;
  onEditProject?: (projectId: string) => void;
}) {
  // The coordinator works the live board (Ilies, 6 Dec 2026: "Yes, Alex, live board"): a job is Active or Stand down
  // from here (never Completed), the job number is the project's (a Manager sets it), and a linked project's name,
  // client and address go to the project only when he changed them. The server checks all of it again.
  const { coordinatorOnly } = useAuth();
  const isNew = editing === "new";
  const { patchProject, modal: bookingsModal } = useProjectPatch();
  // Job / site name, Client, Job number and Address are site identity, not a
  // per-job detail - once a job is linked to a project they're the project's
  // own fields (same as the Projects page edits), so editing them here saves
  // straight to the project and shows the same everywhere immediately. A
  // one-off job with no project keeps its own copy, same as before.
  const linkedProjectId = isNew ? defaultProjectId : (editing as JobDTO).projectId ?? undefined;
  const knownProject = linkedProjectId ? projects.find((p) => p.id === linkedProjectId) : undefined;

  const jobFields: FieldDef[] = [
    // Only ask which project when one isn't already known - once it is, the
    // fields below (starting with the name) *are* that project's own details,
    // so a separate "Project" line would just repeat the same thing twice.
    ...(isNew && !knownProject
      ? ([
          {
            // Active, Inactive and Completed projects (Ilies, 2 Nov 2026; components/ProjectSelect.tsx). A Completed
            // one asks "active again or still completed?"; kept completed (or Inactive), the job save still shows
            // the existing "<project> is marked ..." date check (lib/dateRules.ts) to confirm.
            key: "projectId",
            label: "Project",
            type: "project",
            full: true,
            section: "Job details",
            noneLabel: "— pick a project (or type a one-off below) —",
            projects,
            projectLabel: (p) => {
              const c = projects.find((x) => x.id === p.id)?.client;
              return c ? `${p.name} — ${c}` : p.name;
            },
            onProjectReactivated: onProjectReactivated,
          },
        ] as FieldDef[])
      : []),
    { key: "title", label: "Job / site name", full: true, section: "Job details" },
    { key: "client", label: "Client" },
    coordinatorOnly
      ? { key: "siteCode", label: "Job number", type: "static", staticText: (isNew ? knownProject?.jobNo : (editing as JobDTO).siteCode) || "Set by a Manager" }
      : { key: "siteCode", label: "Job number" },
    { key: "siteAddress", label: "Address", span: 2 },
    { key: "date", label: "Date", type: "date", section: "Shift details" },
    {
      key: "shift",
      label: "Shift",
      type: "select",
      options: [
        { value: "DAY", label: "☀ Day" },
        { value: "NIGHT", label: "☾ Night" },
      ],
    },
    { key: "startTime", label: "Start time", placeholder: "7am" },
    { key: "endTime", label: "Finish time", placeholder: "3:30pm" },
    {
      key: "status",
      label: "Status",
      type: "select",
      full: true,
      options: [
        { value: "ACTIVE", label: PROJECT_STATUS_LABEL.ACTIVE },
        { value: "INACTIVE", label: PROJECT_STATUS_LABEL.INACTIVE },
        ...(coordinatorOnly ? [] : [{ value: "COMPLETED", label: `${PROJECT_STATUS_LABEL.COMPLETED} (moves to the Completed page)` }]),
      ],
    },
    {
      key: "dayBrief",
      label: "Day brief (today only)",
      type: "textarea",
      full: true,
      section: "Work instructions",
    },
  ];

  async function handleSave(v: Record<string, any>) {
    const project = projects.find((p) => p.id === v.projectId);
    const shift = v.shift || "DAY";
    const title = (v.title || project?.name || "").trim();
    if (!title) throw new Error("Pick a project or enter a job name");
    const dflt = (day?: string | null, night?: string | null) =>
      (shift === "NIGHT" ? night : day) || null;
    const status = v.status || "ACTIVE";
    const date = v.date || defaultDate;

    if (isNew && fromInactiveProject && project && status === "COMPLETED") {
      // Bookings still ahead ask "stand down for now?" first (18 Nov 2026, components/ProjectBookingsPrompt.tsx).
      const siteRes = await patchProject(project.id, {
        name: title,
        client: v.client || null,
        jobNo: v.siteCode || null,
        address: v.siteAddress || null,
        status: "COMPLETED",
      });
      if (!siteRes.ok) throw new Error(await serverErrorMessage(siteRes, "Couldn't mark the project complete"));
      const saved = await siteRes.json().catch(() => null);
      await onSaved(null, { isNew: true, moved: false, completed: saved?.status === "COMPLETED" });
      return;
    }

    if (project && coordinatorOnly) {
      // Only what he changed, and never the job number (lib/coordinatorBoard.ts allows name, client, address, status).
      const site: Record<string, string | null> = {};
      if (title !== (project.name ?? "")) site.name = title;
      if ((v.client || null) !== (project.client || null)) site.client = v.client || null;
      if ((v.siteAddress || null) !== (project.address || null)) site.address = v.siteAddress || null;
      if (Object.keys(site).length) {
        const siteRes = await fetch(`/api/projects/${project.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(site) });
        if (!siteRes.ok) throw new Error(await serverErrorMessage(siteRes, "Couldn't save the site details"));
      }
    } else if (project) {
      // These are the project's own fields once it's linked - save them there,
      // not on the job, so every job for this project shows the same thing.
      const siteRes = await fetch(`/api/projects/${project.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: title,
          client: v.client || null,
          jobNo: v.siteCode || null,
          address: v.siteAddress || null,
        }),
      });
      if (!siteRes.ok) throw new Error("Couldn't save the site details");
    }

    const body = {
      title,
      // Left blank, a job takes its client from the project - same as its hours do.
      client: v.client || project?.client || null,
      // The coordinator never sends a job number - it's the project's (CL-003, 6 Dec 2026).
      ...(coordinatorOnly ? {} : { siteCode: v.siteCode || project?.jobNo || null }),
      siteAddress: v.siteAddress || project?.address || null,
      date,
      shift,
      startTime: v.startTime || dflt(project?.dayStart, project?.nightStart),
      endTime: v.endTime || dflt(project?.dayEnd, project?.nightEnd),
      dayBrief: v.dayBrief || null,
      status,
      notRunning: status === "INACTIVE",
    };
    const moved = !isNew && (editing as JobDTO).date !== date;
    const completed = !isNew && status === "COMPLETED" && (editing as JobDTO).status !== "COMPLETED";
    const res = await saveWithDateCheck((dateCheckNote) =>
      fetch(isNew ? "/api/jobs" : `/api/jobs/${(editing as JobDTO).id}`, {
        method: isNew ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...(isNew ? { ...body, projectId: project?.id ?? null } : body), dateCheckNote }),
      })
    );
    if (!res.ok) throw new Error(await serverErrorMessage(res, "Couldn't save job"));
    const saved: JobDTO = await res.json();
    await onSaved(saved, { isNew, moved, completed });
  }

  return (
    <>
    <FormModal
      title={isNew ? "New job" : "Edit job"}
      fields={jobFields}
      wide
      cols={4}
      initial={
        isNew
          ? {
              shift: "DAY",
              status: "ACTIVE",
              projectId: defaultProjectId ?? "",
              date: defaultDate,
              title: knownProject?.name ?? defaultTitle ?? "",
              client: knownProject?.client ?? "",
              siteCode: knownProject?.jobNo ?? "",
              siteAddress: knownProject?.address ?? "",
            }
          : editing
      }
      onSave={handleSave}
      onClose={onClose}
      onDelete={onDelete}
      deleteLabel="Cancel job"
      deleteReasons={CANCEL_REASONS}
      deleteNote="The job is kept (with who and why) - it leaves the board, the calendar and Tracking. Its allocations come off and are kept in the board's history."
      extra={
        (!isNew && onDelete) || onNewProject || (onEditProject && linkedProjectId) ? (
          <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
            {onNewProject && (
              <button type="button" onClick={onNewProject} className="rounded-lg border border-edge px-3 py-1.5 text-xs font-medium text-gray-300 hover:bg-panel2">
                + New project
              </button>
            )}
            {onEditProject && linkedProjectId && (
              <button type="button" onClick={() => onEditProject(linkedProjectId)} className="rounded-lg border border-edge px-3 py-1.5 text-xs font-medium text-gray-300 hover:bg-panel2">
                Edit project
              </button>
            )}
            {!isNew && onDelete && !coordinatorOnly && <HistoryButton model="Job" id={(editing as JobDTO).id} />}
          </div>
        ) : undefined
      }
      submitLabel="Save Job"
    />
    {bookingsModal}
    </>
  );
}
