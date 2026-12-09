// Incident reports classed by the law (Ilies, 9 Dec 2026: "let's create the incident reports based on what they are
// deemed as under the law"; minor ones "we would rather deal with ... in-house as well as in collaboration with the
// builder or the client"). Plain rules - no server imports, so the phone form, the office pages and `npm test` read the
// same lists. Nobody is ever contacted automatically.
//
// The legal test - Work Health and Safety Act 2011 (NSW), Part 3:
//   s35  A "notifiable incident" is (a) the death of a person, (b) a serious injury or illness of a person, or (c) a
//        dangerous incident.
//   s36  "Serious injury or illness" = an injury or illness requiring the person to have (a) immediate treatment as an
//        in-patient in a hospital, or (b) immediate treatment for (i) the amputation of any part of the body, (ii) a
//        serious head injury, (iii) a serious eye injury, (iv) a serious burn, (v) the separation of skin from an
//        underlying tissue (such as degloving or scalping), (vi) a spinal injury, (vii) the loss of a bodily function,
//        (viii) serious lacerations, or (c) medical treatment within 48 hours of exposure to a substance - plus any
//        injury or illness the regulations prescribe, less any of a prescribed kind.
//   s37  "Dangerous incident" = an incident at a workplace that exposes a worker or any other person to a serious risk
//        to health or safety from an immediate or imminent exposure to (a) an uncontrolled escape, spillage or leakage
//        of a substance, (b) an uncontrolled implosion, explosion or fire, (c) an uncontrolled escape of gas or steam,
//        (d) an uncontrolled escape of a pressurised substance, (e) electric shock, (f) the fall or release from a
//        height of any plant, substance or thing, (g) the collapse, overturning, failure or malfunction of, or damage
//        to, any plant that is required to be authorised for use under the regulations, (h) the collapse or partial
//        collapse of a structure, (i) the collapse or failure of an excavation or of any shoring supporting an
//        excavation, (j) the inrush of water, mud or gas in workings, in an underground excavation or tunnel, (k) the
//        interruption of the main system of ventilation in an underground excavation or tunnel, or (l) any other event
//        the regulations prescribe - but not an incident of a prescribed kind.
//   s38  notify the regulator immediately after becoming aware; written notice within 48 hours if the regulator asks;
//        keep the record for at least 5 years.  s39  keep the site undisturbed until an inspector arrives or directs
//        otherwise (except to help someone, make it safe, or as the police / inspector allow).
// Checked 9 Dec 2026 against SafeWork NSW's "Incident notification in NSW" information sheet (the same lists). The
// in-force text on legislation.nsw.gov.au could not be fetched by the build agent (the site refuses automated
// requests), so whether the WHS Regulation 2025 (NSW) prescribes any shock as NOT a dangerous incident is still to be
// confirmed. SafeWork's sheet lists static, extra-low voltage (<= 50 V AC / 120 V DC) and deliberate defibrillator
// shocks as not notifiable; until Ilies decides, every electric shock picked here classes as notifiable - a flag is
// never dropped on a guess.

export const LAW_FORM = "LAW_2026_12"; // stored on every report sent with these questions; null = the old form

// "Did it involve any of these?" (s35(a) + s36). NONE is "None of these" and stands alone.
export const S36_ITEMS = [
  { key: "DEATH", label: "Death", law: "s35(a)" },
  { key: "AMPUTATION", label: "Amputation", law: "s36(b)(i)" },
  { key: "HEAD", label: "Serious head injury", law: "s36(b)(ii)" },
  { key: "EYE", label: "Serious eye injury", law: "s36(b)(iii)" },
  { key: "BURN", label: "Serious burn", law: "s36(b)(iv)" },
  { key: "DEGLOVING", label: "Skin torn away (degloving / scalping)", law: "s36(b)(v)" },
  { key: "SPINAL", label: "Spinal injury", law: "s36(b)(vi)" },
  { key: "BODILY_FUNCTION", label: "Loss of a bodily function", law: "s36(b)(vii)" },
  { key: "LACERATION", label: "Serious cut (laceration)", law: "s36(b)(viii)" },
  { key: "SUBSTANCE_48H", label: "Medical treatment within 48 hours of exposure to a substance", law: "s36(c)" },
] as const;
// "Did any of these happen?" (s37) - asked on every report, because a shock or a fall of a thing is a dangerous
// incident whatever type the supervisor picked. A "Dangerous incident" type must pick one.
export const S37_ITEMS = [
  { key: "SPILL", label: "Uncontrolled escape, spill or leak of a substance", short: "spill or leak of a substance", law: "s37(a)" },
  { key: "EXPLOSION_FIRE", label: "Uncontrolled implosion, explosion or fire", short: "explosion or fire", law: "s37(b)" },
  { key: "GAS_STEAM_PRESSURE", label: "Uncontrolled escape of gas, steam or a pressurised substance", short: "escape of gas, steam or pressure", law: "s37(c)-(d)" },
  { key: "ELECTRIC_SHOCK", label: "Electric shock", short: "electric shock", law: "s37(e)" },
  { key: "FALL_FROM_HEIGHT", label: "Fall or release from height of plant, a substance or a thing", short: "fall from height", law: "s37(f)" },
  { key: "PLANT_FAILURE", label: "Collapse, overturning, failure or damage of plant that needs authorising (e.g. a crane, hoist or pressure vessel)", short: "plant failure", law: "s37(g)" },
  { key: "STRUCTURE_COLLAPSE", label: "Collapse or partial collapse of a structure", short: "structure collapse", law: "s37(h)" },
  { key: "EXCAVATION_COLLAPSE", label: "Collapse or failure of an excavation or its shoring", short: "excavation collapse", law: "s37(i)" },
  { key: "INRUSH", label: "Inrush of water, mud or gas (underground / tunnel)", short: "inrush of water, mud or gas", law: "s37(j)" },
  { key: "VENTILATION", label: "Interruption of the main ventilation in an underground excavation or tunnel", short: "loss of underground ventilation", law: "s37(k)" },
] as const;
export const NONE_OF_THESE = "NONE";
export type S36Key = (typeof S36_ITEMS)[number]["key"];
export type S37Key = (typeof S37_ITEMS)[number]["key"];

export type LawReason = "DEATH" | "SERIOUS_INJURY" | "DANGEROUS_INCIDENT";
export type LawClass = "NOTIFIABLE" | "NOT_NOTIFIABLE";
// s37 = everything ticked (kept as answered); counted = the ticks that make it a dangerous incident (a battery / low
// voltage or static shock is ticked but not counted - see SHOCK_SOURCES).
export type Classified = { cls: LawClass; reasons: LawReason[]; s36: S36Key[]; s37: S37Key[]; counted: S37Key[] };

// ELECTRIC SHOCK - the power source (Ilies, 9 Dec 2026: "add mains battery etc"). Asked (required) whenever "Electric
// shock" is ticked. SafeWork NSW's guidance on incident notification says minor shocks from static electricity or from
// extra-low-voltage sources (for example a battery-powered / cordless tool) are generally not notifiable, while a shock
// from mains voltage is. The text of the WHS Regulation 2025 (NSW) on this couldn't be fetched when this was built (9 Dec
// 2026) - so "Don't know" counts as a shock (notifiable), and a battery / low voltage or static shock does not count on
// its own (the class then comes from the other answers) and puts "Possibly notifiable - check" on the office's list.
export const SHOCK_SOURCES = [
  { key: "MAINS", label: "Mains power (240 V / 415 V, a lead, plug or corded tool)", short: "mains power", counts: true },
  { key: "LOW_VOLTAGE", label: "Battery or low voltage (cordless tool, 12-50 V)", short: "battery or low voltage", counts: false },
  { key: "STATIC", label: "Static", short: "static", counts: false },
  { key: "UNKNOWN", label: "Don't know", short: "not known", counts: true },
] as const;
export type ShockSource = (typeof SHOCK_SOURCES)[number]["key"];
export const isShockSource = (v: unknown): v is ShockSource => SHOCK_SOURCES.some((s) => s.key === v);
// A shock counts unless the source is known to be battery / low voltage or static (a report from before this question,
// with no answer, keeps counting it as it did).
export const shockCounts = (src: string | null | undefined) => !SHOCK_SOURCES.some((s) => s.key === src && !s.counts);
export const countedS37 = <T extends string>(s37: readonly T[], src: string | null | undefined): T[] =>
  (shockCounts(src) ? [...s37] : s37.filter((k) => k !== "ELECTRIC_SHOCK"));
export const shockSourceLabel = (k: string | null | undefined) => SHOCK_SOURCES.find((s) => s.key === k)?.label ?? null;
// The phone's / the office's answer, checked: needed when "Electric shock" is ticked, otherwise dropped.
export function readShockSource(s37: readonly string[], v: unknown): ShockSource | null | { error: string } {
  if (!s37.includes("ELECTRIC_SHOCK")) return null;
  return isShockSource(v) ? v : { error: "What was the power source? Pick one (Don't know is fine)." };
}

const s36Keys = new Set<string>(S36_ITEMS.map((i) => i.key));
const s37Keys = new Set<string>(S37_ITEMS.map((i) => i.key));

// The answer to one of the two questions: a list of keys, or ["NONE"] alone. -> the keys (NONE = []), or why not.
export function readLawList(v: unknown, which: "s36" | "s37"): string[] | { error: string } {
  const known = which === "s36" ? s36Keys : s37Keys;
  const ask = which === "s36" ? "Did it involve any of these? Tick them, or None of these." : "Did any of these happen? Tick them, or None of these.";
  if (!Array.isArray(v) || v.length === 0 || v.length > known.size) return { error: ask };
  if (v.some((x) => typeof x !== "string" || (x !== NONE_OF_THESE && !known.has(x)))) return { error: ask };
  const keys = [...new Set(v as string[])];
  if (keys.includes(NONE_OF_THESE)) return keys.length === 1 ? [] : { error: `"None of these" can't go with another tick.` };
  return keys;
}

// The class, by the law only. Admitted to hospital as an in-patient is s36(a) whatever else was ticked.
export function classifyIncident(x: { treatment: string; s36: readonly string[]; s37: readonly string[]; shockSource?: string | null }): Classified {
  const s36 = x.s36.filter((k): k is S36Key => s36Keys.has(k));
  const s37 = x.s37.filter((k): k is S37Key => s37Keys.has(k));
  const counted = countedS37(s37, x.shockSource);
  const reasons: LawReason[] = [];
  if (s36.includes("DEATH")) reasons.push("DEATH");
  if (x.treatment === "ADMITTED" || s36.some((k) => k !== "DEATH")) reasons.push("SERIOUS_INJURY");
  if (counted.length) reasons.push("DANGEROUS_INCIDENT");
  return { cls: reasons.length ? "NOTIFIABLE" : "NOT_NOTIFIABLE", reasons, s36, s37, counted };
}

// "dangerous incident (electric shock)", "serious injury or illness", "death" - joined with " and ". No body part, no
// treatment, no names: this goes on a phone's lock screen and in the class line.
export function classWords(c: { reasons: readonly string[]; s37: readonly string[] }): string {
  const parts: string[] = [];
  if (c.reasons.includes("DEATH")) parts.push("death");
  if (c.reasons.includes("SERIOUS_INJURY")) parts.push("serious injury or illness");
  if (c.reasons.includes("DANGEROUS_INCIDENT")) {
    const what = S37_ITEMS.filter((i) => c.s37.includes(i.key)).map((i) => i.short);
    parts.push(`dangerous incident${what.length ? ` (${what.join(", ")})` : ""}`);
  }
  return parts.join(" and ");
}
// The sections behind the class, for the report: "s35(a), s36(b)(i), s37(e)".
export function lawSections(c: { treatment: string; s36: readonly string[]; s37: readonly string[] }): string {
  const out: string[] = [];
  if (c.treatment === "ADMITTED") out.push("s36(a)");
  for (const i of S36_ITEMS) if (c.s36.includes(i.key)) out.push(i.law);
  for (const i of S37_ITEMS) if (c.s37.includes(i.key)) out.push(i.law);
  return out.join(", ");
}
export const s36Label = (k: string) => S36_ITEMS.find((i) => i.key === k)?.label ?? k;
export const s37Label = (k: string) => S37_ITEMS.find((i) => i.key === k)?.label ?? k;

// Kill switch for the notifiable alert to the directors and the coordinator: INCIDENT_NOTIFIABLE_ALERTS=off -> every
// report gets today's owner-only push.
export const notifiableAlertsOn = (env: Record<string, string | undefined> = process.env) => (env.INCIDENT_NOTIFIABLE_ALERTS ?? "").trim().toLowerCase() !== "off";

// ---------- IL-003: "Possibly notifiable - check" (office list and page only) ----------
// Ilies approved 9 Dec 2026. A marker for the office on a report the law classes NOT_NOTIFIABLE but that could have
// turned serious since: a doctor / clinic visit or lost time, or any treatment beyond first aid to the head, face,
// eyes, neck or back. Never on the report body, the print, the email, a push or the site link. It clears once the
// class is changed (reclassified) or someone records "checked - not notifiable" (both IncidentClassEvent, with why).
export const CHECK_BODY_PARTS = ["Head", "Face", "Eye(s)", "Neck", "Upper back", "Lower back"] as const;
// Also (9 Dec 2026, the electric-shock question) a shock ticked as battery / low voltage or static.
export function possiblyNotifiable(x: { cls: LawClass | null; treatment: string; bodyPart: string; hasClassEvents: boolean; shockNotCounted?: boolean }): boolean {
  if (x.cls !== "NOT_NOTIFIABLE" || x.hasClassEvents) return false;
  if (x.shockNotCounted) return true;
  if (x.treatment === "MEDICAL" || x.treatment === "LOST_TIME") return true;
  const beyondFirstAid = x.treatment !== "NONE" && x.treatment !== "FIRST_AID";
  return beyondFirstAid && (CHECK_BODY_PARTS as readonly string[]).includes(x.bodyPart);
}

// ---------- the regulator-notification record (notifiable reports only; office side) ----------
// Append-only rows (IncidentRegulatorEvent), each with who and when; the newest of each kind is the current answer.
export const REGULATOR_KINDS = [
  { key: "NOTIFIED", label: "SafeWork NSW notified" }, // when + by whom (s38(1)-(2))
  { key: "REFERENCE", label: "Notification / reference number" },
  { key: "SITE", label: "Site preserved (s39)" }, // left undisturbed? if not: what was disturbed and why
  { key: "INSPECTOR", label: "Inspector attended" }, // yes / no, when
  { key: "WRITTEN_NOTICE", label: "Written notice within 48 hours (s38(4))" }, // requested? when sent
] as const;
export type RegulatorKind = (typeof REGULATOR_KINDS)[number]["key"];
export const regulatorLabel = (k: string) => REGULATOR_KINDS.find((x) => x.key === k)?.label ?? k;
export type RegulatorInput = { kind: RegulatorKind; happenedAt: Date | null; text: string | null; yes: boolean | null };

// ---------- the email summary (Ilies, 9 Dec 2026: "Keep it super simple ... just say hi, please see attached incident
// report. Then the site location and the persons injured ... is it a notifiable injury? Yes or no? Then that's it.") ----
// Built by plain code from the report's own fields - never by any AI. No recipient: Ilies picks one each time.
// injured: the names ticked "Injured?" on the phone (IL-005); null = a report sent before that tick existed.
// notifiable: null = an old-form report not reclassified yet (IL-002) -> "To be confirmed".
export type EmailInput = { number: string; site: string; occurredAt: string; injured: string[] | null; notifiable: boolean | null };
export const sydneyDate = (iso: string) => new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(iso));
export function incidentEmail(d: EmailInput): { subject: string; body: string } {
  const subject = `Incident report ${d.number} - ${d.site} - ${sydneyDate(d.occurredAt)}`;
  const body = [
    "Hi,",
    "",
    "Please see attached incident report.",
    "",
    `Site: ${d.site}`,
    `Person(s) injured: ${d.injured === null ? "See the attached report" : d.injured.length ? d.injured.join(", ") : "None"}`,
    `Notifiable: ${d.notifiable === null ? "To be confirmed" : d.notifiable ? "Yes" : "No"}`,
  ].join("\n");
  return { subject, body };
}
export const incidentMailto = (e: { subject: string; body: string }) => `mailto:?subject=${encodeURIComponent(e.subject)}&body=${encodeURIComponent(e.body)}`;
// IL-005 (Ilies chose (b), 9 Dec 2026): "Injured?" is ticked per person on the phone. The typed "others" are one per
// line; their keys are "O:<line index>" on the phone and "O<i>" once stored, the people's "P:<crew id>" -> "P<i>".
export const otherLines = (others: string | null | undefined) => (others ?? "").split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
