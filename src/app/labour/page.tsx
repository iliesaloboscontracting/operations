"use client";

import RegisterPage, { StatusPill } from "@/components/RegisterPage";
import { FieldDef } from "@/components/FormModal";
import { RegColumn } from "@/components/RegisterPage";
import { ResourceDTO } from "@/lib/types";
import { effectiveStatus, money, REGISTER_ROLE_OPTIONS, STATUS_LABEL, STATUS_OPTIONS, whereToday } from "@/lib/resource";
import { useAuth } from "@/components/AuthProvider";
import FullTimeMark from "@/components/board/FullTimeMark";
import { isFullTime } from "@/lib/fullTime";
import Link from "next/link";
import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/apiFetch";
import { isAgentLogin } from "@/lib/people/agent";

const CATEGORIES = ["Office", "Site Manager", "Truck Driver", "Labourer"];
const SECTION_TITLES: Record<string, string> = {
  Office: "Office",
  "Site Manager": "Site Managers",
  "Truck Driver": "Truck Drivers",
  Labourer: "Labourers",
};

// A short "$X/hr" / "$X/day" / "$X/yr" summary for the register table - the
// full breakdown (night/travel/regional/weekend loadings) only shows in the
// edit form.
function payRateSummary(r: ResourceDTO): string {
  if (r.payRateBasis === "SALARY") return r.annualSalary ? `${money(r.annualSalary)}/yr` : "TBC";
  if (r.payRateBasis === "DAY_RATE") return r.ordinaryRate ? `${money(r.ordinaryRate)}/day` : "TBC";
  if (r.payRateBasis === "HOURLY") return r.ordinaryRate ? `${money(r.ordinaryRate)}/hr` : "TBC";
  return "TBC";
}

const PAY_RATE_FIELDS: FieldDef[] = [
  // Accounts stage 2: who goes in the pay run. ABN workers invoice; employees are paid through Xero.
  { key: "engagement", label: "Engagement", type: "select", options: [{ value: "", label: "Not set" }, { value: "EMPLOYEE", label: "Employee (pay run)" }, { value: "ABN", label: "ABN (invoices)" }] },
  {
    key: "payRateBasis",
    label: "Pay basis",
    type: "select",
    section: "Pay rate (Admin only)",
    options: [
      { value: "", label: "— not set —" },
      { value: "HOURLY", label: "Hourly" },
      { value: "SALARY", label: "Salary" },
      { value: "DAY_RATE", label: "Day rate" },
    ],
  },
  { key: "annualSalary", label: "Annual salary", type: "number", placeholder: "e.g. 100000" },
  { key: "ordinaryRate", label: "Ordinary rate", type: "number", placeholder: "e.g. 45" },
  { key: "nightRate", label: "Night rate", type: "number" },
  { key: "travelRate", label: "Driving/tools/travel rate", type: "number" },
  { key: "regionalDayRate", label: "Regional day rate", type: "number" },
  { key: "regionalNightRate", label: "Regional night rate", type: "number" },
  { key: "saturdayRate", label: "Saturday rate", type: "number" },
  { key: "sundayRate", label: "Sunday rate", type: "number" },
  {
    key: "payRateConfirmed",
    label: "Confirmed?",
    type: "select",
    options: [
      { value: "false", label: "TBC - not yet confirmed" },
      { value: "true", label: "Confirmed" },
    ],
  },
  { key: "payRateNotes", label: "Pay rate notes", type: "textarea", full: true },
];

// Days-a-week limit (12 Nov 2026, lib/dayLimit): set by an Admin only; the board refuses a day over it and Sign-ins flags it.
const DAY_LIMIT_FIELD: FieldDef = {
  key: "maxDaysPerWeek",
  label: "Days a week (most)",
  type: "select",
  section: "Days-a-week limit (Admin only)",
  options: [{ value: "", label: "No limit" }, ...[1, 2, 3, 4, 5, 6].map((n) => ({ value: String(n), label: `${n} day${n === 1 ? "" : "s"} a week (Mon–Sun)` }))],
};

// Full-time (22 Nov 2026, lib/fullTime): an orange tile on the board. Managers and Admins (the only ones who can open
// this form) set it; the server checks it again.
const FULL_TIME_FIELD: FieldDef = {
  key: "fullTime",
  label: "Full-time",
  type: "select",
  options: [
    { value: "false", label: "No" },
    { value: "true", label: "Yes - orange tile on the board" },
  ],
};

export default function LabourPage() {
  const { isAdmin, canEdit, user } = useAuth();
  // A person's page (8 Dec 2026): Managers and Admins click a name to see everything we hold on them - never the
  // Building Agent login (its page would refuse anyway).
  const people = canEdit && !isAgentLogin(user?.email);
  const [checks, setChecks] = useState<{ id: string; name: string; count: number }[]>([]);
  // PP2-002 ("crew only"): only crew names link - office staff and directors don't have a person page.
  const [crew, setCrew] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!people) return;
    apiFetch("/api/labour/checks").then(async (r) => { if (r.ok) { const j = await r.json(); setChecks(j.people ?? []); setCrew(new Set(j.crew ?? [])); } }).catch(() => {});
  }, [people]);

  const columns: RegColumn<ResourceDTO>[] = [
    {
      label: "Name",
      render: (r) => (
        <span className="inline-flex items-center gap-1.5">
          {people && crew.has(r.id) ? (
            <Link href={`/labour/${r.id}`} onClick={(e) => e.stopPropagation()} className="font-medium text-brand-200 hover:underline" data-testid="person-link">{r.name}</Link>
          ) : <span className="font-medium">{r.name}</span>}
          {isFullTime(r) && <FullTimeMark />}
        </span>
      ),
    },
    { label: "Role", render: (r) => r.role },
    { label: "Pay class", render: (r) => r.payClass },
    { label: "Phone", render: (r) => r.phone },
    { label: "Email", render: (r) => r.email },
    { label: "Where today", render: (r) => whereToday(r) },
    // Managers and Admins see the limit (it isn't sent to anyone else).
    { label: "Days/wk", render: (r) => (r.maxDaysPerWeek ? <span className="rounded-full bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-sky-200">{r.maxDaysPerWeek} d/wk</span> : null) },
    {
      label: "Status",
      render: (r) => {
        const s = effectiveStatus(r);
        return <StatusPill value={s} label={STATUS_LABEL[s]} />;
      },
    },
  ];
  if (isAdmin) {
    columns.push({
      label: "Pay rate",
      render: (r) => (
        <span className="inline-flex items-center gap-1.5">
          {payRateSummary(r)}
          {!r.payRateConfirmed && (
            <span className="rounded-full bg-amber-900/60 px-1.5 py-0.5 text-[9px] font-semibold uppercase text-amber-300">
              TBC
            </span>
          )}
        </span>
      ),
    });
  }

  return (
    <RegisterPage<ResourceDTO>
      config={{
        title: "Labour",
        subtitle: people ? "Our own crew. Click a name for their tickets, photos and details." : "Our own crew.",
        header: () => checks.length > 0 ? (
          <div className="mb-3 rounded-xl border border-amber-500/40 bg-amber-900/20 px-3 py-2 text-sm text-amber-100" data-testid="ticket-checks">
            Ticket photos from phones to check:{" "}
            {checks.map((c, i) => <span key={c.id}>{i > 0 && ", "}<Link href={`/labour/${c.id}`} className="font-medium underline">{c.name}</Link>{c.count > 1 ? ` (${c.count})` : ""}</span>)}
          </div>
        ) : null,
        addLabel: "Add worker",
        itemNoun: "worker",
        api: "/api/resources",
        historyModel: "Resource", // every change kept, who and when (10 Nov 2026) - pay fields Admin only
        query: "type=PERSONNEL",
        sectionOf: (r) => SECTION_TITLES[r.category ?? ""] ?? r.category ?? "Other",
        sectionOrder: Object.values(SECTION_TITLES),
        searchText: (r) => `${r.name} ${r.role} ${r.phone} ${r.email} ${r.tickets}`,
        statusOf: effectiveStatus,
        statusOptions: STATUS_OPTIONS,
        newDefaults: { type: "PERSONNEL", category: "Labourer", role: "General labour", payClass: "Labourer", status: "AVAILABLE", fullTime: false },
        columns,
        fields: [
          { key: "name", label: "Name", required: true },
          { key: "category", label: "Group", type: "select", options: CATEGORIES },
          { key: "role", label: "Role", type: "select", options: REGISTER_ROLE_OPTIONS },
          { key: "payClass", label: "Pay class" },
          { key: "phone", label: "Phone" },
          { key: "email", label: "Email" },
          { key: "tickets", label: "Tickets / licences", full: true },
          { key: "status", label: "Status", type: "select", options: [{ value: "AVAILABLE", label: "Available (auto)" }, { value: "LEAVE", label: "On leave" }, { value: "DOWN", label: "Unavailable" }] },
          FULL_TIME_FIELD,
          { key: "notes", label: "Notes", type: "textarea" },
          ...(isAdmin ? [...PAY_RATE_FIELDS, DAY_LIMIT_FIELD] : []),
        ],
      }}
    />
  );
}
