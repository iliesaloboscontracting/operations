"use client";

// Calendar events (Ilies approved 1 Dec 2026; rules in lib/calendarEvents/rules.ts): site visits, dilapidations,
// inductions, meetings, deliveries, inspections - things on a day that aren't jobs. Shown as small pills (a kind icon,
// the time, the title) on a neutral background with a sky-blue edge, so they never read as a project's tile. Clicking
// one opens its panel: the details, its history, and - for Managers, Admins and the coordinator - Edit, Cancel (with a
// reason) and Restore. Nothing here touches the board, crew or costs.
import { useCallback, useEffect, useState } from "react";
import { CalendarDays, Camera, ClipboardCheck, HardHat, MapPin, Truck, Users, X, type LucideIcon } from "lucide-react";
import FormModal, { type FieldDef } from "@/components/FormModal";
import { apiFetch, serverErrorMessage } from "@/lib/apiFetch";
import { fmtDay } from "@/lib/dates";
import type { PickerProject } from "@/lib/projectPicker";
import {
  EVENT_KINDS, FIELD_LABEL, KIND_LABEL, timeWords,
  type CalendarEventChangeDTO, type CalendarEventDTO, type EventFields, type EventKind,
} from "@/lib/calendarEvents/rules";

export const KIND_ICON: Record<EventKind, LucideIcon> = {
  SITE_VISIT: MapPin,
  DILAPIDATION: Camera,
  INDUCTION: HardHat,
  MEETING: Users,
  DELIVERY: Truck,
  INSPECTION: ClipboardCheck,
  OTHER: CalendarDays,
};

export function KindIcon({ kind, size = 12 }: { kind: EventKind; size?: number }) {
  const I = KIND_ICON[kind] ?? CalendarDays;
  return <I size={size} aria-hidden className="shrink-0" />;
}

const pillWords = (e: CalendarEventDTO) =>
  `${e.kindLabel}: ${e.title}${timeWords(e) ? ` · ${timeWords(e)}` : ""}${e.projectName ? ` · ${e.projectName}` : ""}${e.cancelled ? " (cancelled)" : ""}\nClick for the details`;

// One event on a day: icon, time, title. `wide` adds the kind's name (week view, agenda, day view).
export function EventPill({ ev, onOpen, wide = false }: { ev: CalendarEventDTO; onOpen: (id: string) => void; wide?: boolean }) {
  const t = timeWords(ev);
  return (
    <button
      type="button"
      onClick={() => onOpen(ev.id)}
      title={pillWords(ev)}
      className={`flex w-full min-w-0 items-center gap-1 rounded-[4px] border border-sky-400/40 border-l-[3px] border-l-sky-400 bg-sky-500/10 px-1 text-left text-[10px] leading-[16px] text-sky-100 hover:bg-sky-500/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 ${
        ev.cancelled ? "opacity-60 line-through" : ""
      }`}
    >
      <KindIcon kind={ev.kind} size={11} />
      {t && <span className="shrink-0 font-semibold">{ev.startTime}</span>}
      {wide && <span className="shrink-0 text-sky-300">{ev.kindLabel} ·</span>}
      <span className="truncate">{ev.title}</span>
    </button>
  );
}

// A day's events stacked (month / week grid cell, agenda day). At most `max` shown, then "+N more".
export function DayEvents({ list, onOpen, wide = false, max = 3 }: { list: CalendarEventDTO[]; onOpen: (id: string) => void; wide?: boolean; max?: number }) {
  const [all, setAll] = useState(false);
  if (!list.length) return null;
  const shown = all ? list : list.slice(0, max);
  return (
    <div className="flex min-w-0 flex-col gap-px">
      {shown.map((e) => <EventPill key={e.id} ev={e} onOpen={onOpen} wide={wide} />)}
      {list.length > shown.length && (
        <button type="button" onClick={() => setAll(true)} className="text-left text-[10px] text-sky-300 hover:underline">
          +{list.length - shown.length} more
        </button>
      )}
    </div>
  );
}

// The events between from and to, grouped by day (for views that have no day boxes: the 3-month timeline).
export function EventsList({ list, onOpen }: { list: CalendarEventDTO[]; onOpen: (id: string) => void }) {
  if (!list.length) return null;
  const days = [...new Set(list.map((e) => e.date))];
  return (
    <details open className="mb-3 rounded-lg border border-sky-400/30 bg-panel px-3 py-2 text-sm">
      <summary className="cursor-pointer select-none text-xs font-semibold uppercase tracking-wide text-sky-300">Events ({list.length})</summary>
      <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {days.map((d) => (
          <div key={d} className="min-w-0">
            <div className="text-[11px] font-semibold text-gray-400">{fmtDay(d, { weekday: "short", day: "numeric", month: "short" })}</div>
            <DayEvents list={list.filter((e) => e.date === d)} onOpen={onOpen} wide max={6} />
          </div>
        ))}
      </div>
    </details>
  );
}

// ---------- the add / edit form ----------

const CANCEL_REASONS = ["Rescheduled - a new event is added", "Called off by the client", "Weather", "Added by mistake"] as const;

const formFields = (projects: PickerProject[], onProjectReactivated?: (id: string) => void): FieldDef[] => [
  { key: "kind", label: "Type", type: "select", options: EVENT_KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] })), required: true },
  { key: "date", label: "Date", type: "date", required: true },
  { key: "title", label: "Title", required: true, full: true, placeholder: "e.g. Dilapidation report with the builder" },
  { key: "startTime", label: "Start", placeholder: "e.g. 7am (optional)" },
  { key: "endTime", label: "Finish", placeholder: "e.g. 9:30am (optional)" },
  { key: "projectId", label: "Project (optional)", type: "project", projects, noneLabel: "Not for a project", full: true, onProjectReactivated },
  { key: "address", label: "Address (optional)", full: true },
  { key: "note", label: "Note (optional)", type: "textarea", placeholder: "Who's going, what to bring. No prices." },
];

export function EventForm({
  editing, defaultDate, projects, onSaved, onClose, onProjectReactivated,
}: {
  editing?: CalendarEventDTO;
  defaultDate: string;
  projects: PickerProject[];
  onSaved: (ev: CalendarEventDTO) => void;
  onClose: () => void;
  onProjectReactivated?: (id: string) => void;
}) {
  const initial: Record<string, string> = editing
    ? { kind: editing.kind, date: editing.date, title: editing.title, startTime: editing.startTime ?? "", endTime: editing.endTime ?? "", projectId: editing.projectId ?? "", address: editing.address ?? "", note: editing.note ?? "" }
    : { kind: "SITE_VISIT", date: defaultDate, title: "", startTime: "", endTime: "", projectId: "", address: "", note: "" };
  async function save(v: Record<string, string>) {
    const body: Partial<EventFields> & { expectedUpdatedAt?: string } = {
      kind: v.kind as EventKind, date: v.date, title: v.title, startTime: v.startTime || null, endTime: v.endTime || null,
      projectId: v.projectId || null, address: v.address || null, note: v.note || null,
    };
    if (editing) body.expectedUpdatedAt = editing.updatedAt;
    const res = await apiFetch(editing ? `/api/calendar/events/${editing.id}` : "/api/calendar/events", {
      method: editing ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(await serverErrorMessage(res, "Couldn't save the event"));
    onSaved(await res.json());
  }
  async function cancel(reason?: string) {
    if (!editing) return;
    const res = await apiFetch(`/api/calendar/events/${editing.id}/cancel`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason, expectedUpdatedAt: editing.updatedAt }),
    });
    if (!res.ok) throw new Error(await serverErrorMessage(res, "Couldn't cancel the event"));
    onSaved(await res.json());
  }
  return (
    <FormModal
      title={editing ? "Change event" : "Add event"}
      fields={formFields(projects, onProjectReactivated)}
      initial={initial}
      onSave={save}
      onClose={onClose}
      onDelete={editing ? cancel : undefined}
      deleteLabel="Cancel event"
      deleteReasons={CANCEL_REASONS}
      deleteNote="The event is kept, marked cancelled - it can be restored."
      extra={
        <p className="mt-3 text-[11px] text-gray-500">
          An event isn't a job: it never goes on the board, a day sheet or costs. Everyone who reads the calendar sees it.
        </p>
      }
      submitLabel={editing ? "Save changes" : "Add event"}
    />
  );
}

// ---------- the panel ----------

const fmtWhen = (iso: string) =>
  new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
const ACTION_WORDS: Record<CalendarEventChangeDTO["action"], string> = { CREATED: "Added", EDITED: "Changed", CANCELLED: "Cancelled", RESTORED: "Restored" };
const showValue = (k: keyof EventFields, v: unknown, projects: PickerProject[]) => {
  if (v == null || v === "") return "(blank)";
  if (k === "kind") return KIND_LABEL[v as EventKind] ?? String(v);
  if (k === "projectId") return projects.find((p) => p.id === v)?.name ?? "a project";
  if (k === "date") return fmtDay(String(v), { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  return String(v);
};

export function EventPanel({
  id, canEdit, projects, onClose, onChanged, onProjectReactivated,
}: {
  id: string;
  canEdit: boolean;
  projects: PickerProject[];
  onClose: () => void;
  onChanged: () => void;
  onProjectReactivated?: (id: string) => void;
}) {
  const [data, setData] = useState<{ event: CalendarEventDTO; history: CalendarEventChangeDTO[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await apiFetch(`/api/calendar/events/${id}`);
    if (!res.ok) return setError(await serverErrorMessage(res, "Couldn't load the event"));
    setData(await res.json());
  }, [id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !editing && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, editing]);

  async function restore() {
    if (!data) return;
    setBusy(true);
    setError(null);
    const res = await apiFetch(`/api/calendar/events/${id}/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expectedUpdatedAt: data.event.updatedAt }),
    });
    setBusy(false);
    if (!res.ok) { setError(await serverErrorMessage(res, "Couldn't restore it")); await load(); return; }
    await load();
    onChanged();
  }

  const e = data?.event;
  return (
    <div className="animate-overlay-in fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[2px]" onClick={onClose}>
      <div onClick={(x) => x.stopPropagation()} className="animate-modal-in max-h-full w-full max-w-lg overflow-y-auto rounded-2xl border border-edge bg-panel p-5 shadow-soft-lg">
        <div className="mb-3 flex items-start justify-between gap-3">
          <div className="min-w-0">
            {e && (
              <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-sky-300">
                <KindIcon kind={e.kind} size={13} /> {e.kindLabel} · event
              </div>
            )}
            <h2 className={`text-base font-semibold text-gray-100 ${e?.cancelled ? "line-through opacity-70" : ""}`}>{e?.title ?? "Event"}</h2>
          </div>
          <button type="button" onClick={onClose} className="-mr-1 -mt-1 shrink-0 rounded-md p-1 text-gray-500 hover:bg-panel2 hover:text-gray-200" aria-label="Close" title="Close (Esc)">
            <X size={18} />
          </button>
        </div>
        {!data && !error && <div className="py-6 text-center text-sm text-gray-500">Loading...</div>}
        {error && <div className="mb-3 rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-2 text-xs text-red-400">{error}</div>}
        {e && (
          <>
            {e.cancelled && (
              <div className="mb-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                Cancelled{e.cancelledByName ? ` by ${e.cancelledByName}` : ""}{e.cancelledAt ? `, ${fmtWhen(e.cancelledAt)}` : ""}{e.cancelReason ? ` - ${e.cancelReason}` : ""}
              </div>
            )}
            <dl className="grid grid-cols-[6rem_1fr] gap-x-3 gap-y-1.5 text-sm">
              <dt className="text-gray-500">When</dt>
              <dd className="text-gray-200">
                {fmtDay(e.date, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
                {timeWords(e) && <span className="text-gray-400"> · {timeWords(e)}</span>}
              </dd>
              {e.projectName && (<><dt className="text-gray-500">Project</dt><dd className="text-gray-200">{e.projectName}</dd></>)}
              {e.address && (<><dt className="text-gray-500">Address</dt><dd className="break-words text-gray-200">{e.address}</dd></>)}
              {e.note && (<><dt className="text-gray-500">Note</dt><dd className="whitespace-pre-wrap break-words text-gray-200">{e.note}</dd></>)}
              <dt className="text-gray-500">Added by</dt>
              <dd className="text-gray-400">{e.createdByName}, {fmtWhen(e.createdAt)}</dd>
            </dl>
            {canEdit && (
              <div className="mt-4 flex flex-wrap gap-2">
                {!e.cancelled ? (
                  <button type="button" onClick={() => setEditing(true)} className="rounded-lg bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-500">
                    Change or cancel
                  </button>
                ) : (
                  <button type="button" disabled={busy} onClick={restore} className="rounded-lg border border-edge px-3 py-2 text-sm text-gray-200 hover:bg-panel2 disabled:opacity-50">
                    Restore event
                  </button>
                )}
              </div>
            )}
            <details className="mt-4 border-t border-edge pt-3">
              <summary className="cursor-pointer select-none text-xs font-semibold uppercase tracking-wide text-gray-400">History ({data.history.length})</summary>
              <ol className="mt-2 space-y-2 text-xs">
                {data.history.map((h) => (
                  <li key={h.id} className="rounded-md bg-panel2/60 px-2 py-1.5">
                    <div className="text-gray-300">
                      <span className="font-semibold">{ACTION_WORDS[h.action] ?? h.action}</span> by {h.byName} · <span className="text-gray-500">{fmtWhen(h.at)}</span>
                    </div>
                    {h.action === "EDITED" && h.after && (
                      <ul className="mt-0.5 text-gray-400">
                        {(Object.keys(h.after) as (keyof EventFields)[]).map((k) => (
                          <li key={k} className="break-words">
                            {FIELD_LABEL[k] ?? k}: {showValue(k, h.before?.[k], projects)} → {showValue(k, h.after?.[k], projects)}
                          </li>
                        ))}
                      </ul>
                    )}
                    {h.reason && h.action === "CANCELLED" && <div className="mt-0.5 break-words text-gray-400">Why: {h.reason}</div>}
                  </li>
                ))}
              </ol>
            </details>
          </>
        )}
      </div>
      {editing && e && (
        <div onClick={(x) => x.stopPropagation()}>
          <EventForm
            editing={e}
            defaultDate={e.date}
            projects={projects}
            onProjectReactivated={onProjectReactivated}
            onSaved={() => { load(); onChanged(); }}
            onClose={() => setEditing(false)}
          />
        </div>
      )}
    </div>
  );
}
