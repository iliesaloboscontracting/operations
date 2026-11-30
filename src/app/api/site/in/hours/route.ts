import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { readHoursPass, validDeviceId } from "@/lib/signin";
import { linkSafe } from "@/lib/dailyLog/rules";
import { clientIp } from "@/lib/throttle";
import { hit, NO_PASS, pickWeek, WINDOW_REFUSED } from "@/lib/myHours/rules";
import { claimHoursPass, currentWeek, myWeekFor, passStillGood } from "@/lib/myHours/store";

// POST /api/site/in/hours - "My hours" (Ilies, 30 Nov 2026: "approve the my hours plan with share"): a Labour-register
// person's own week on their own phone. Read only - nothing here writes.
//   { action: "WEEK", pass, deviceId, week? }  -> { week } (this week and the 4 before it only - WINDOW_REFUSED else)
//   { action: "CLAIM", deviceId, me }          -> { hoursPass: { pass, expires } } | 404 (nothing to claim)
// Public like the rest of /api/site/in (it rides the photos tunnel's api/site/.* route - no Cloudflare change). The pass
// is in the body, never the address. It is what a supervisor-QR sign-in from this phone gave it (lib/signin.ts
// makeHoursPass, lib/myHours/store.ts - Ilies, 30 Nov 2026: "supervisor QR only for the hours pass"); a forged,
// expired, other-phone or travel pass is 401. Typed-name labour hire never has one. The reply is the person's own row
// of the Timesheets page narrowed to dates, places, times, lunch, hours, flags, totals and the status - no rate, pay
// basis, id or other person; linkSafe on every reply.
const g = globalThis as unknown as { __myHoursHits?: Map<string, { n: number; at: number }> };
const hits = (g.__myHoursHits ??= new Map());
// MH-004 (Ilies approved 30 Nov 2026): each read builds the company's week, so reads are limited - a minute each.
const WEEK_PER_PASS = 20;
const WEEK_PER_ADDRESS = 120;
const CLAIM_PER_PHONE = 10;
const CLAIM_PER_ADDRESS = 60;
const TOO_MANY = "Too many tries - wait a minute.";

export const POST = withErrorHandling(async (req: NextRequest) => {
  const body = await req.json().catch(() => ({}));
  const deviceId = body?.deviceId;
  if (body?.action === "CLAIM") {
    if (!validDeviceId(deviceId)) return send({ error: NO_PASS }, 401);
    if (!hit(hits, `claim-ip:${clientIp(req.headers)}`, CLAIM_PER_ADDRESS) || !hit(hits, `claim-dev:${deviceId}`, CLAIM_PER_PHONE)) return send({ error: TOO_MANY }, 429);
    const made = await claimHoursPass(body.me, deviceId);
    return made ? send({ hoursPass: made }, 200) : send({ error: NO_PASS }, 404);
  }
  if (body?.action !== "WEEK") return send({ error: "Unknown request." }, 400);
  if (!hit(hits, `week-ip:${clientIp(req.headers)}`, WEEK_PER_ADDRESS)) return send({ error: TOO_MANY }, 429);
  const pass = validDeviceId(deviceId) ? readHoursPass(body.pass, deviceId) : null;
  if (!pass || !validDeviceId(deviceId)) return send({ error: NO_PASS }, 401);
  // MH-009: keyed on who the pass is for and the phone - not the raw string, so "<pass>.x" counts against the same 20.
  if (!hit(hits, `pass:${pass.passKey}|${deviceId}`, WEEK_PER_PASS)) return send({ error: TOO_MANY }, 429);
  const week = pickWeek(body.week, currentWeek());
  if (!week) return send({ error: WINDOW_REFUSED }, 400);
  if (!(await passStillGood(pass.passKey, deviceId))) return send({ error: NO_PASS }, 401);
  const out = await myWeekFor(pass.passKey, week);
  if (!out) return send({ error: NO_PASS }, 401);
  return send({ week: out }, 200);
});

// Nothing with a dollar figure ever leaves on a link; never cached.
function send(x: unknown, status: number) {
  if (!linkSafe(x)) return NextResponse.json({ error: "Something went wrong - tell the office." }, { status: 500, headers: { "Cache-Control": "no-store" } });
  return NextResponse.json(x, { status, headers: { "Cache-Control": "no-store" } });
}
