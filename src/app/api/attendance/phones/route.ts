import { NextRequest, NextResponse } from "next/server";
import { guard, guardOrCoordinator, getCurrentUser } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { BUILDING_AGENT_EMAIL } from "@/lib/session";
import { listPhones, releasePhone } from "@/lib/phoneLock/store";
import { releaseReason } from "@/lib/phoneLock/rules";

// Phone binding (30 Nov 2026, Ilies: "approve the phone sign-in rule"; lib/phoneLock) - the Sign-ins page's "Phones".
// GET  -> the phones set up for someone: masked (last 4 only), the owner's name, since / last used, how many different
//         people signed in on it (60 days), and the recent history. The same logins as the Sign-ins page (the coordinator
//         reads it too); no device id beyond the last 4 characters, no times of anyone else, no money.
// POST { ref, reason } -> release a phone (Managers / Admins only - never the coordinator, never the Building Agent): the
//         next person to sign in on it becomes its owner. Kept in PhoneBindingEvent (who, when, why).
export const GET = withErrorHandling(async () => {
  const denied = await guardOrCoordinator("MANAGER");
  if (denied) return denied;
  return NextResponse.json(await listPhones(), { headers: { "Cache-Control": "no-store" } });
});

export const POST = withErrorHandling(async (req: NextRequest) => {
  const denied = await guard("MANAGER");
  if (denied) return denied;
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  if ((user.email ?? "").trim().toLowerCase() === BUILDING_AGENT_EMAIL.toLowerCase()) {
    return NextResponse.json({ error: "Operations AI can't release a phone - a person in the office does that." }, { status: 403 });
  }
  const body = await req.json().catch(() => ({}));
  const reason = releaseReason(body.reason);
  if (!reason) return NextResponse.json({ error: "Say why the phone is being released (no amounts)." }, { status: 400 });
  const out = await releasePhone(body.ref, reason, user.name ?? "Office");
  if ("error" in out) return NextResponse.json({ error: out.error }, { status: 400 });
  return NextResponse.json({ ok: true, message: `Released${out.owner ? ` - it was set up for ${out.owner}` : ""}. The next person to sign in on it becomes its owner.` });
});
