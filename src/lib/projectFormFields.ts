import type { FieldDef } from "@/components/FormModal";
import { PROJECT_STATUS_LABEL } from "./projectLists";

// The basic project form (name, client, address, hours, notes...) - shared by
// the Projects page's "Add project" and the project page's "Edit details", so
// there's one form, not two. The Project File's own fields (Site, Contacts,
// Scope exclusions...) are edited on the project page itself.
export const PROJECT_FORM_FIELDS: FieldDef[] = [
  { key: "name", label: "Job / site name", required: true, full: true },
  { key: "client", label: "Client", placeholder: "e.g. CD Constructions" },
  { key: "jobNo", label: "Job number", placeholder: "Project folder no., e.g. 26_171" },
  { key: "quoteNo", label: "Quote number", placeholder: "e.g. 26_255" },
  { key: "address", label: "Address", full: true },
  {
    key: "status",
    label: "Status",
    type: "select",
    options: [
      { value: "ACTIVE", label: PROJECT_STATUS_LABEL.ACTIVE },
      { value: "INACTIVE", label: PROJECT_STATUS_LABEL.INACTIVE },
      { value: "COMPLETED", label: `${PROJECT_STATUS_LABEL.COMPLETED} (moves to the Completed page)` },
    ],
  },
  { key: "startDate", label: "Start date", type: "date" },
  { key: "dayStart", label: "Day start", placeholder: "7am" },
  { key: "dayEnd", label: "Day end", placeholder: "3:30pm" },
  { key: "nightStart", label: "Night start", placeholder: "10pm" },
  { key: "nightEnd", label: "Night end", placeholder: "6am" },
  { key: "unpaidBreakMinutes", label: "Unpaid meal break (minutes)", type: "number", placeholder: "30" },
  { key: "notes", label: "Notes (internal)", type: "textarea" },
];

// AB-006 (Ilies approved 10 Dec 2026): the unpaid meal break changes people's hours, so the coordinator's project forms
// leave it out - a new project of his takes the schema's 30 minutes, an existing one keeps its own (the server refuses
// any other value from him: lib/coordinatorBoard.ts coordinatorProjectWrite).
export const projectFormFieldsFor = (coordinator: boolean): FieldDef[] =>
  coordinator ? PROJECT_FORM_FIELDS.filter((f) => f.key !== "unpaidBreakMinutes") : PROJECT_FORM_FIELDS;
