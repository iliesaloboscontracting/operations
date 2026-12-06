"use client";

// The coordinator's project form (Ilies, 6 Dec 2026: "allow him to create new projects. allow access to change project
// names" - "Name, client, address, status"). Adding: name, client, address, status (Active / Stand down), start date and
// usual hours. Changing: name, client, address and status only. The server refuses anything else (400) and a Completed
// or archived project (403) - lib/coordinatorBoard.ts coordinatorProjectWrite. No money field anywhere.
import FormModal, { type FieldDef } from "../FormModal";
import { serverErrorMessage } from "@/lib/apiFetch";
import { PROJECT_STATUS_LABEL } from "@/lib/projectLists";

export type CoordinatorProject = { id: string; name: string; client?: string | null; address?: string | null; status?: string | null };

const STATUS_OPTIONS = [
  { value: "ACTIVE", label: PROJECT_STATUS_LABEL.ACTIVE },
  { value: "INACTIVE", label: PROJECT_STATUS_LABEL.INACTIVE },
];

const BASE: FieldDef[] = [
  { key: "name", label: "Project name", required: true, full: true },
  { key: "client", label: "Client" },
  { key: "status", label: "Status", type: "select", options: STATUS_OPTIONS, required: true },
  { key: "address", label: "Site address", full: true },
];
const ON_ADD: FieldDef[] = [
  { key: "startDate", label: "Start date", type: "date" },
  { key: "dayStart", label: "Day start", placeholder: "e.g. 7am", section: "Usual hours (optional)" },
  { key: "dayEnd", label: "Day finish", placeholder: "e.g. 3:30pm", section: "Usual hours (optional)" },
  { key: "nightStart", label: "Night start", placeholder: "e.g. 9pm", section: "Usual hours (optional)" },
  { key: "nightEnd", label: "Night finish", placeholder: "e.g. 5am", section: "Usual hours (optional)" },
];

export default function CoordinatorProjectForm({
  project,
  onSaved,
  onClose,
}: {
  project: CoordinatorProject | null; // null = a new project
  onSaved: (saved: { id: string; name: string }) => void | Promise<void>;
  onClose: () => void;
}) {
  const adding = !project;
  const initial = adding
    ? { name: "", client: "", address: "", status: "ACTIVE", startDate: "", dayStart: "", dayEnd: "", nightStart: "", nightEnd: "" }
    : { name: project.name ?? "", client: project.client ?? "", address: project.address ?? "", status: project.status ?? "ACTIVE" };

  async function save(values: Record<string, any>) {
    // A change sends only what changed (an untouched box never goes back to the server).
    const body: Record<string, string> = {};
    for (const [k, v] of Object.entries(values)) {
      const s = typeof v === "string" ? v.trim() : "";
      if (adding ? s !== "" : s !== String((initial as Record<string, string>)[k] ?? "").trim()) body[k] = s;
    }
    if (!adding && !Object.keys(body).length) return; // nothing changed - the form just closes
    const res = await fetch(adding ? "/api/projects" : `/api/projects/${project!.id}`, {
      method: adding ? "POST" : "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(await serverErrorMessage(res, adding ? "Couldn't add the project." : "Couldn't save the project."));
    const saved = (await res.json()) as { id: string; name: string };
    await onSaved(saved);
  }

  return (
    <FormModal
      title={adding ? "New project" : "Edit project"}
      fields={adding ? [...BASE, ...ON_ADD] : BASE}
      initial={initial}
      onSave={save}
      onClose={onClose}
      submitLabel={adding ? "Add project" : "Save"}
      extra={
        <p className="text-xs text-gray-500">
          {adding
            ? "Contract value, job number and the rest of the Project File are filled in by a Manager or Admin."
            : "Only the name, client, address and status can be changed here. Marking a project Completed is for a Manager or Admin."}
        </p>
      }
    />
  );
}
