// The person involved (or a witness) signs the incident report (Ilies, 8 Dec 2026: "build into the system a way for the
// guy affected to sign the report.. similar to how we do swms" -> "go"). The owner makes a one-off signing link on the
// incident page (only the owner - incident records are the owner's and the directors'); the person opens it on any phone
// (/site/sign/<secret>, rides the photos tunnel like every /site/ page), reads the report, says whether it's a true
// account, may add their own words, and signs with a finger. Only the secret's sha256 is stored; 7 days; one signature;
// the owner can cancel it. A witness's page leaves out the treatment and body-part fields - but the supervisor's own
// account ("what happened", "done straight away") is shown to both and often describes the injury (IS-003, Ilies accepted
// 8 Dec 2026: the witness needs the account to confirm it). Nothing about the report goes back to
// the supervisor's link. Append-only: a request is only ever marked used / cancelled; a sign-off is never changed.
// Never the Building Agent (Operations AI) or any AI. Typed words are untrusted data. Kill switch INCIDENT_SIGN=off.
import { createHash, randomBytes } from "node:crypto";
import { prisma } from "../prisma";
import { readSignature } from "./checks";
import { MONEY_REFUSED, hasMoney, incidentNo, scrubbedError, treatmentLabel, typeLabel } from "./rules";
import { serial } from "./store";
import { UNSAFE_NAME, UNSAFE_TEXT } from "../unsafeText";

type Fail = { error: string; status: number };
const ID = /^[a-z0-9]{10,40}$/;
export const SIGN_DAYS = 7;
export const SIGN_LIMITS = { requestsPerIncident: 20, name: 80, statement: 2000 };
export const ROLES = { PERSON: "Person involved", WITNESS: "Witness" } as const;
export type SignRole = keyof typeof ROLES;
export const signOn = () => (process.env.INCIDENT_SIGN ?? "").trim().toLowerCase() !== "off";
export const SIGN_DECLARATION = "I have read this incident report. My answer below, my own words and my signature are kept with the report by Lobos Contracting.";

const hashOf = (secret: string) => createHash("sha256").update(secret).digest("hex");
export const isSecret = (s: unknown): s is string => typeof s === "string" && /^[A-Za-z0-9_-]{43}$/.test(s);
const tidy = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim().slice(0, max + 1) : "");

// The owner's input for a new link: who it's for and their part.
export function parseSignRequest(b: Record<string, unknown>): { name: string; role: SignRole } | { error: string } {
  const name = tidy(b.name, SIGN_LIMITS.name).replace(/\s+/g, " ");
  if (name.length < 2) return { error: "Type the person's name." };
  if (name.length > SIGN_LIMITS.name) return { error: `The name - at most ${SIGN_LIMITS.name} characters.` };
  if (UNSAFE_NAME.test(name)) return { error: "Use plain letters for the name." };
  if (hasMoney(name)) return { error: MONEY_REFUSED }; // IS-002
  if (b.role !== "PERSON" && b.role !== "WITNESS") return { error: "Pick: the person involved or a witness." };
  return { name, role: b.role };
}

// What the person sends.
export function parseSignOff(b: Record<string, unknown>): { name: string; agrees: boolean; statement: string | null; signature: unknown } | { error: string } {
  const name = tidy(b.name, SIGN_LIMITS.name).replace(/\s+/g, " ");
  if (name.length < 2) return { error: "Type your name." };
  if (name.length > SIGN_LIMITS.name || UNSAFE_NAME.test(name)) return { error: "Type your name in plain letters." };
  if (hasMoney(name)) return { error: MONEY_REFUSED }; // IS-002
  if (b.agrees !== true && b.agrees !== false) return { error: "Pick one: it's a true account, or you don't agree with it." };
  const statement = tidy(b.statement, SIGN_LIMITS.statement);
  if (statement.length > SIGN_LIMITS.statement) return { error: `Your own words - at most ${SIGN_LIMITS.statement} characters.` };
  if (UNSAFE_TEXT.test(statement)) return { error: "Your own words have characters that can't be kept - type them again." };
  if (statement && hasMoney(statement)) return { error: MONEY_REFUSED }; // IS-002
  if (!b.agrees && statement.length < 3) return { error: "Say what you don't agree with in your own words." };
  if (b.ack !== true) return { error: "Tick that you've read the report." };
  return { name, agrees: b.agrees, statement: statement || null, signature: b.signature };
}

export type SignRequestDTO = {
  id: string; role: SignRole; roleLabel: string; name: string; by: string; at: string; expiresAt: string;
  state: "OPEN" | "SIGNED" | "EXPIRED" | "CANCELLED";
  signOff: { id: string; name: string; agrees: boolean; statement: string | null; at: string } | null;
};
const stateOf = (r: { usedAt: Date | null; cancelledAt: Date | null; expiresAt: Date }, now: Date): SignRequestDTO["state"] =>
  r.usedAt ? "SIGNED" : r.cancelledAt ? "CANCELLED" : r.expiresAt <= now ? "EXPIRED" : "OPEN";

// ---------- the owner / DIRECTOR side ----------

export async function signRequests(incidentId: string, now = new Date()): Promise<SignRequestDTO[]> {
  if (!ID.test(incidentId)) return [];
  const rows = await prisma.incidentSignRequest.findMany({
    where: { incidentId }, orderBy: { createdAt: "asc" },
    select: { id: true, role: true, name: true, createdByName: true, createdAt: true, expiresAt: true, usedAt: true, cancelledAt: true,
      signOff: { select: { id: true, name: true, agrees: true, statement: true, createdAt: true } } },
  });
  return rows.map((r) => ({
    id: r.id, role: r.role as SignRole, roleLabel: ROLES[r.role as SignRole] ?? r.role, name: r.name, by: r.createdByName, at: r.createdAt.toISOString(),
    expiresAt: r.expiresAt.toISOString(), state: stateOf(r, now),
    signOff: r.signOff ? { id: r.signOff.id, name: r.signOff.name, agrees: r.signOff.agrees, statement: r.signOff.statement, at: r.signOff.createdAt.toISOString() } : null,
  }));
}

// A new link -> { secret } (shown once, never stored). The owner only (the route checks it).
export async function createSignRequest(incidentId: string, who: { id: string; name: string }, b: Record<string, unknown>, now = new Date()): Promise<{ secret: string; request: SignRequestDTO } | Fail> {
  if (!signOn()) return { error: "Signing links are switched off.", status: 503 };
  if (!ID.test(incidentId)) return { error: "not found", status: 404 };
  const p = parseSignRequest(b);
  if ("error" in p) return { error: p.error, status: 400 };
  return serial(async () => {
    const d = await prisma.incidentReport.findUnique({ where: { id: incidentId }, select: { id: true } });
    if (!d) return { error: "not found", status: 404 };
    if ((await prisma.incidentSignRequest.count({ where: { incidentId } })) >= SIGN_LIMITS.requestsPerIncident) return { error: "That's a lot of signing links for one report - cancel the ones you don't need.", status: 429 };
    const secret = randomBytes(32).toString("base64url");
    const r = await prisma.incidentSignRequest.create({
      data: { incidentId, tokenHash: hashOf(secret), role: p.role, name: p.name, createdById: who.id, createdByName: who.name.slice(0, 80), expiresAt: new Date(now.getTime() + SIGN_DAYS * 864e5) },
      select: { id: true },
    });
    const request = (await signRequests(incidentId, now)).find((x) => x.id === r.id)!;
    return { secret, request };
  });
}

// Cancel an unsigned link (the owner). Conditional on it still being open.
export async function cancelSignRequest(incidentId: string, requestId: string, now = new Date()): Promise<{ ok: true } | Fail> {
  if (!ID.test(incidentId) || !ID.test(requestId)) return { error: "not found", status: 404 };
  const n = await prisma.incidentSignRequest.updateMany({ where: { id: requestId, incidentId, usedAt: null, cancelledAt: null }, data: { cancelledAt: now } });
  return n.count ? { ok: true } : { error: "That link is already signed or cancelled.", status: 409 };
}

export async function signOffSignature(incidentId: string, signOffId: string): Promise<Buffer | null> {
  if (!ID.test(incidentId) || !ID.test(signOffId)) return null;
  const s = await prisma.incidentSignOff.findFirst({ where: { id: signOffId, incidentId }, select: { png: true } });
  return s ? Buffer.from(s.png) : null;
}

// ---------- the person's phone (/site/sign/<secret>) ----------

export type SignPageDTO = {
  number: string; project: string; when: string; where: string; type: string;
  injury: { treatment: string; bodyPart: string } | null; // the person involved only - never a witness
  whatHappened: string; doneStraightAway: string;
  forName: string; role: SignRole; roleLabel: string; declaration: string;
  state: "OPEN" | "SIGNED" | "EXPIRED" | "CANCELLED";
};
const sydney = (d: Date) => new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney", weekday: "short", day: "2-digit", month: "2-digit", year: "numeric", hour: "numeric", minute: "2-digit" }).format(d).replace(",", "");

async function requestFor(secret: string) {
  if (!isSecret(secret)) return null;
  return prisma.incidentSignRequest.findUnique({
    where: { tokenHash: hashOf(secret) },
    select: { id: true, incidentId: true, role: true, name: true, expiresAt: true, usedAt: true, cancelledAt: true,
      incident: { select: { number: true, projectName: true, occurredAt: true, location: true, type: true, treatment: true, bodyPart: true, whatHappened: true, immediateAction: true, form: true } } },
  });
}

// What the phone shows. A link that's been signed, cancelled or has run out shows only that (no report).
export async function signPage(secret: string, now = new Date()): Promise<{ page: SignPageDTO } | Fail> {
  if (!signOn()) return { error: "Signing is switched off - call the office.", status: 503 };
  const r = await requestFor(secret);
  if (!r) return { error: "This signing link isn't valid. Ask the office for a new one.", status: 404 };
  const state = stateOf(r, now);
  const role = r.role as SignRole;
  const i = r.incident;
  const open = state === "OPEN";
  // IS-005: a used, cancelled or run-out link says only that - no name, no INC number, nothing of the report.
  if (!open) return { page: { number: "", project: "", when: "", where: "", type: "", injury: null, whatHappened: "", doneStraightAway: "", forName: "", role, roleLabel: ROLES[role] ?? role, declaration: "", state } };
  return {
    page: {
      number: incidentNo(i.number), project: open ? i.projectName : "", when: open ? sydney(i.occurredAt) : "", where: open ? i.location : "", type: open ? typeLabel(i.type) : "",
      injury: open && role === "PERSON" ? { treatment: treatmentLabel(i.treatment, !i.form), bodyPart: i.bodyPart } : null, // old form: its old label
      whatHappened: open ? i.whatHappened : "", doneStraightAway: open ? i.immediateAction : "",
      forName: r.name, role, roleLabel: ROLES[role] ?? role, declaration: SIGN_DECLARATION, state,
    },
  };
}

// Sign. Conditional on the link still being open (two taps, or a cancel in between -> 409). -> { number }
export async function signIncident(secret: string, body: Record<string, unknown>, ip: string | null, now = new Date()): Promise<{ number: string } | Fail> {
  if (!signOn()) return { error: "Signing is switched off - call the office.", status: 503 };
  const r = await requestFor(secret);
  if (!r) return { error: "This signing link isn't valid. Ask the office for a new one.", status: 404 };
  if (stateOf(r, now) !== "OPEN") return { error: "This link has already been used or has run out. Ask the office for a new one.", status: 409 };
  const p = parseSignOff(body);
  if ("error" in p) return { error: p.error, status: 400 };
  const sig = readSignature(p.signature, "Your signature");
  if ("error" in sig) return { error: sig.error, status: 400 };
  return serial(async () => {
    try {
      return await prisma.$transaction(async (tx) => {
        const used = await tx.incidentSignRequest.updateMany({ where: { id: r.id, usedAt: null, cancelledAt: null, expiresAt: { gt: now } }, data: { usedAt: now } });
        if (!used.count) return { error: "This link has already been used or has run out. Ask the office for a new one.", status: 409 } as Fail;
        await tx.incidentSignOff.create({
          data: { incidentId: r.incidentId, requestId: r.id, role: r.role, name: p.name, agrees: p.agrees, statement: p.statement, png: sig.png, bytes: sig.bytes, sha256: sig.sha256, ip: ip && /^[0-9a-fA-F:.]{3,45}$/.test(ip) ? ip : null },
        });
        return { number: incidentNo(r.incident.number) };
      });
    } catch (e) {
      throw scrubbedError("Saving an incident sign-off", e);
    }
  });
}
