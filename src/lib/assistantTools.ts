// Read-only tools the AI assistant can call (Brief: AI assistant, phase 1).
// Every tool is a thin wrapper around an existing, already-tested API route -
// never a fresh Prisma query and never raw SQL - so the assistant always sees
// exactly what a Manager would see in the UI, with the same role gating, the
// same money-guard rules, and no separate copy of business logic to drift out
// of sync. The assistant route itself is Manager+ only (see chat/route.ts),
// so these are allowed to include cost/contract figures the way Tracking does.
//
// Deliberately no write tools in this phase - the assistant can look, not
// touch. A wrong or hallucinated answer is a minor annoyance; a wrong write
// to the live board is a real operational incident, so that's out of scope
// until read-only has proven itself.

import type Anthropic from "@anthropic-ai/sdk";
import { AMOUNT_TAG, linkLabel, stripMoney } from "./dailyLog/money";
import { toPublicResource } from "./serializeResource";
import { withoutAmounts } from "./coordinatorHire";

export type ToolName = "get_jobs" | "get_tracking_summary" | "get_projects" | "get_resources" | "search_documents";

export const ASSISTANT_TOOLS: Anthropic.Tool[] = [
  {
    name: "get_jobs",
    description:
      "Get every job scheduled on a specific date - site, client, shift, times, day brief, and who/what is assigned (crew with role, plant, vehicles, hire), plus which jobs are stood down. Use this for 'who's on X tomorrow', 'what's running on date Y', 'does anyone need a supervisor'.",
    input_schema: {
      type: "object",
      properties: {
        date: { type: "string", description: "YYYY-MM-DD" },
      },
      required: ["date"],
    },
  },
  {
    name: "get_tracking_summary",
    description:
      "Get every active project's cost-to-date (plant, attachments, trucks, hire, labour-hire, own-crew labour, total), contract value where known, and idle/overdue hired items. Use this for 'what's project X cost so far', 'which jobs are over/under budget', 'what hire is sitting idle'.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "get_projects",
    description:
      "Get the list of all projects with status (active/inactive/completed), client, job number, address and contract value. Use this for 'what projects do we have', 'is project X still active', 'who's the client for Y'.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "get_resources",
    description:
      "Get the full resource register - crew, plant, attachments, vehicles and hire - with type, status (available/on site/down/leave), and for hire items the agency and on/off-hire dates. Use this for 'is X available', 'what plant do we have', 'what's on hire right now'.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "search_documents",
    description:
      "Search the company's SharePoint site & safety documents (SWMS, inductions, toolbox talks, hot work permits, work plans, methodologies, checklists, waste documents, templates, drawings, programmes, meeting minutes, quality records, registers) by keywords. Returns up to 8 matches: file name, folder, revision, date and a short snippet. Use this for 'what does the SWMS for X say about Y', 'which job has a hot work permit', 'is there a methodology for Z'. Contracts, estimates and tenders are not searchable here.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "A few keywords, e.g. 'asbestos removal night works'" },
      },
      required: ["query"],
    },
  },
];

const PATH_FOR: Record<ToolName, (input: Record<string, unknown>) => string> = {
  get_jobs: (input) => `/api/jobs?date=${encodeURIComponent(String(input.date))}`,
  get_tracking_summary: () => `/api/tracking`,
  get_projects: () => `/api/projects`,
  get_resources: () => `/api/resources`,
  // LCI phase 6 (Ilies, 1 Nov 2026: snippets to the Assistant): site & safety folders only (scope=site), never the
  // commercial ones - our prices never go to an AI.
  search_documents: (input) => `/api/documents?scope=site&q=${encodeURIComponent(String(input.query ?? "").slice(0, 200))}`,
};

// What a document search hands the model: the top 8, without links or paths, the highlight marks removed.
// DSO-001 (Ilies approved 1 Nov 2026 - rates never go to an AI): every dollar amount in a name or snippet becomes
// "(amount not recorded)", and spreadsheets (.xlsx / .csv - bare numbers with no "$") are left out; they stay
// searchable on the Documents page.
export function documentHits(data: unknown): unknown {
  const d = data as { off?: string; hits?: { name: string; folder: string; revision: string | null; modified: string | null; snippet: string }[] };
  if (d?.off) return { off: d.off };
  return {
    hits: (d?.hits ?? []).filter((h) => !/\.(xlsx|csv)$/i.test(h.name)).slice(0, 8).map((h) => ({
      name: stripMoney(h.name).text, folder: h.folder, revision: h.revision, modified: h.modified,
      snippet: stripMoney(h.snippet.replace(/[\u0001\u0002]/g, "")).text,
    })),
  };
}

// What the projects list hands the model. PP-006 (Ilies approved 3 Nov 2026, "drop"): the notes scratchpad and the
// contract value notes are free text that can carry rates and prices, so the model never gets them. The contract
// value itself stays, as before.
const PROJECT_FIELDS_NOT_FOR_MODEL = ["notes", "contractValueNotes"];
export function projectsForModel(data: unknown): unknown {
  if (!Array.isArray(data)) return data;
  return data.map((p) => {
    if (!p || typeof p !== "object") return p;
    const out = { ...(p as Record<string, unknown>) };
    for (const k of PROJECT_FIELDS_NOT_FOR_MODEL) delete out[k];
    return out;
  });
}

// What the tracking summary hands the model. PP-007 (Ilies approved 3 Nov 2026, "approve PP-007, remove rates"):
// free-text notes (contract value, supplier invoice, labour lines) and every rate (a person's labour rate, a hire
// item's day rate, the idle-hire rate) are dropped - totals, contract values and health stay. Anything that isn't
// the expected shape fails closed.
const OMIT = (row: unknown, keys: string[]) => {
  if (!row || typeof row !== "object") return row;
  const out = { ...(row as Record<string, unknown>) };
  for (const k of keys) delete out[k];
  return out;
};
const omitEach = (rows: unknown, keys: string[]) => (Array.isArray(rows) ? rows.map((r) => OMIT(r, keys)) : rows);
export function trackingForModel(data: unknown): unknown {
  const d = data as { projects?: unknown; idleHire?: { items?: unknown } } | null;
  if (!d || typeof d !== "object" || !Array.isArray(d.projects)) return { error: "Unexpected reply" };
  return {
    ...d,
    projects: d.projects.map((p) => {
      const out = OMIT(p, ["contractValueNotes"]) as Record<string, unknown>;
      out.invoiced = omitEach(out.invoiced, ["notes"]);
      out.labour = omitEach(out.labour, ["notes", "rateUsed"]);
      out.hireLabourEstimate = omitEach(out.hireLabourEstimate, ["rateUsed"]);
      out.hireItems = omitEach(out.hireItems, ["dayRate"]);
      return out;
    }),
    idleHire: d.idleHire && typeof d.idleHire === "object" ? { ...d.idleHire, items: omitEach(d.idleHire.items, ["rateUsed"]) } : d.idleHire,
  };
}

// What the resource register and the day's jobs hand the model. PP-008 (Ilies approved 3 Nov 2026): every resource
// goes through the Viewer cut of toPublicResource - no pay rates, day rates, hire rates or delivery / collection
// costs, whoever is asking - and its free-text notes are dropped. Names, types, status, hire dates and the day's
// crew stay. Anything that isn't a list fails closed. PP-009 (approved 3 Nov 2026): every amount typed into the free
// text that's left (hire source / reference / legacy start and finish, detail, a job's day brief) is taken out the
// same way the coordinator's replies are (withoutAmounts) - the words stay. PP-013 (option b, approved 4 Nov 2026):
// names and addresses (NAME_KEYS) only lose a "$"-led amount (linkLabel), so "12 Grand Pde Brighton" or "3 Pound Rd"
// reach the model whole. PP-011: a list entry that isn't a record goes through the same walk.
const NAME_KEYS = new Set(["title", "client", "siteAddress", "siteCode", "name", "agency", "identifier", "signedInAs"]);
const nameForModel = (s: string) => (/[$＄﹩]/.test(s) ? linkLabel(s, AMOUNT_TAG) : s);
function textForModel(x: unknown, key?: string): unknown {
  if (typeof x === "string") return key && NAME_KEYS.has(key) ? nameForModel(x) : withoutAmounts(x);
  if (Array.isArray(x)) return x.map((v) => textForModel(v));
  if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, textForModel(v, k)]));
  return x;
}
// FT-001 (Ilies, 22 Nov 2026, "approve b"): who is full-time is for the board's colours only - never sent to the model.
// SEC-VDR-A (Ilies approved 14 Dec 2026): a person's or a hire company's phone and email, and a person's tickets, never go
// to the AI provider either. `agency` stays - it's the company's name, which "what's on hire" needs; the register keeps no
// other agency contact field (its notes are dropped above).
export const RESOURCE_FIELDS_NOT_FOR_MODEL = ["notes", "fullTime", "phone", "email", "tickets"] as const;
function resourceForModel(r: unknown): unknown {
  if (!r || typeof r !== "object") return textForModel(r);
  const out = toPublicResource({ ...(r as Record<string, unknown>) }, "VIEWER");
  for (const k of RESOURCE_FIELDS_NOT_FOR_MODEL) delete out[k];
  return textForModel(out);
}
export function resourcesForModel(data: unknown): unknown {
  if (!Array.isArray(data)) return { error: "Unexpected reply" };
  return data.map(resourceForModel);
}
export function jobsForModel(data: unknown): unknown {
  if (!Array.isArray(data)) return { error: "Unexpected reply" };
  return data.map((j) => {
    if (!j || typeof j !== "object") return textForModel(j);
    const out = { ...(j as Record<string, unknown>) };
    if (!Array.isArray(out.assignments)) delete out.assignments;
    else out.assignments = out.assignments.map((a) =>
      a && typeof a === "object" ? { ...a, resource: resourceForModel((a as { resource?: unknown }).resource) } : a);
    return textForModel(out);
  });
}

// Executes a tool call by hitting our own API route with the caller's session
// cookie forwarded - so it's gated by the exact same guard() check and returns
// the exact same shape the real page renders from, nothing more.
export async function runTool(
  name: string,
  input: Record<string, unknown>,
  origin: string,
  cookie: string | null
): Promise<{ ok: boolean; data: unknown }> {
  // PP-014 (approved 4 Nov 2026): own keys only - "constructor" or "toString" is an unknown tool, not a crash.
  if (!Object.hasOwn(PATH_FOR, name)) return { ok: false, data: { error: `Unknown tool: ${name}` } };
  const build = PATH_FOR[name as ToolName];
  const res = await fetch(`${origin}${build(input)}`, {
    headers: cookie ? { cookie } : undefined,
  });
  const data = await res.json().catch(() => ({ error: "Non-JSON response" }));
  if (!res.ok) return { ok: false, data };
  if (name === "search_documents") return { ok: true, data: documentHits(data) };
  if (name === "get_projects") return { ok: true, data: projectsForModel(data) };
  if (name === "get_tracking_summary") return { ok: true, data: trackingForModel(data) };
  if (name === "get_resources") return { ok: true, data: resourcesForModel(data) };
  if (name === "get_jobs") return { ok: true, data: jobsForModel(data) };
  // PP-010 (approved 3 Nov 2026): a tool with no filter of its own above hands the model nothing.
  return { ok: false, data: { error: "No filter for this tool" } };
}
