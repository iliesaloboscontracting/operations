import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { readHoursPass, validDeviceId } from "@/lib/signin";
import { linkSafe } from "@/lib/dailyLog/rules";
import { clientIp } from "@/lib/throttle";
import { hit } from "@/lib/myHours/rules";
import { passStillGood } from "@/lib/myHours/store";
import { resourceIdOfPass } from "@/lib/myHours/rules";
import { MY_TICKETS_OFF, NO_TICKET_PASS, PHONE_MAX_BODY, SEND_LIMITS } from "@/lib/people/rules";
import { phoneAllowed, phoneTickets, sendFromPhone } from "@/lib/people/store";

// POST /api/site/in/tickets - "My tickets" (Ilies, 8 Dec 2026: ticket photos "Worker sends from phone"): a
// Labour-register person's own tickets on their own phone, and a photo of one sent for the office to check.
//   { action: "LIST", pass, deviceId }                                  -> { mine }
//   { action: "SEND", pass, deviceId, ticketId | kind, note?, dataUrl } -> { ok } (waits as "Sent by worker - check")
// Public like the rest of /api/site/in (the photos tunnel's api/site/.* route - no Cloudflare change). The pass is the
// "my hours" pass (lib/signin.ts makeHoursPass - a supervisor-QR sign-in of that person on that phone), in the body,
// re-checked every time (lib/myHours/store.ts passStillGood). Replies: names, expiry dates, "photo on file" and what
// happened to their own sends - never a ticket number, an address, another person or a dollar figure (linkSafe).
const g = globalThis as unknown as { __myTicketsHits?: Map<string, { n: number; at: number }> };
const hits = (g.__myTicketsHits ??= new Map());
// PP2-007 (Ilies approved 8 Dec 2026): a shrunk phone photo is 1-2 MB - nothing over 4 MB is read.
const MAX_BODY = PHONE_MAX_BODY;
const TOO_MANY = "Too many tries - wait a minute.";

export const POST = withErrorHandling(async (req: NextRequest) => {
  // PP2-006 (Ilies approved 8 Dec 2026): MY_TICKETS=off switches the phone side off; the office page keeps working.
  if ((process.env.MY_TICKETS ?? "").trim().toLowerCase() === "off") return send({ error: MY_TICKETS_OFF, off: true }, 503);
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return send({ error: "That photo is too big - take it again." }, 413);
  if (!hit(hits, `ip:${clientIp(req.headers)}`, SEND_LIMITS.perMinutePerAddress)) return send({ error: TOO_MANY }, 429);
  const body = await req.json().catch(() => undefined);
  if (body === undefined) return send({ error: "That photo is too big - take it again." }, 413);
  const b = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const deviceId = b.deviceId;
  const pass = validDeviceId(deviceId) ? readHoursPass(b.pass, deviceId) : null;
  if (!pass || !validDeviceId(deviceId)) return send({ error: NO_TICKET_PASS }, 401);
  const resourceId = resourceIdOfPass(pass.passKey);
  if (!resourceId) return send({ error: NO_TICKET_PASS }, 401);
  const action = b.action;
  if (action !== "LIST" && action !== "SEND") return send({ error: "Unknown request." }, 400);
  const limit = action === "LIST" ? SEND_LIMITS.listPerMinutePerPass : SEND_LIMITS.perMinutePerPass;
  if (!hit(hits, `${action}:${pass.passKey}|${deviceId}`, limit)) return send({ error: TOO_MANY }, 429);
  if (!(await passStillGood(pass.passKey, deviceId))) return send({ error: NO_TICKET_PASS }, 401);
  // PP2-005 / PP2-002: only an active crew member (switched off on the register, office staff, directors: nothing).
  if (!(await phoneAllowed(resourceId))) return send({ error: NO_TICKET_PASS }, 401);
  if (action === "SEND") {
    const out = await sendFromPhone(resourceId, deviceId, b);
    if ("error" in out) return send({ error: out.error }, out.status);
  }
  const mine = await phoneTickets(resourceId);
  if (!mine) return send({ error: NO_TICKET_PASS }, 401);
  return send({ ok: true, mine }, 200);
});

function send(x: unknown, status: number) {
  if (!linkSafe(x)) return NextResponse.json({ error: "Something went wrong - tell the office." }, { status: 500, headers: { "Cache-Control": "no-store" } });
  return NextResponse.json(x, { status, headers: { "Cache-Control": "no-store" } });
}
