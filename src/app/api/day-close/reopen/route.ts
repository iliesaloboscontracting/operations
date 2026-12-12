import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, guard } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { prisma } from "@/lib/prisma";
import { pushToUsers } from "@/lib/push";
import { OWNER_EMAIL } from "@/lib/owner";
import { reopenClosedDays } from "@/lib/dayReopen";
import { reopenInputError } from "@/lib/reopenInput";
import { AGENT_REOPEN_SOURCE, agentReopenAlert, instructionError, instructionReason, isReopenAgent } from "@/lib/agentReopen";

// POST /api/day-close/reopen { dates: ["YYYY-MM-DD", ...], reason } -> re-opens every CLOSED day named, all or none
// (12 Dec 2026, Ilies). Admin only and a reason, exactly as re-opening one day. Days that aren't closed are left alone
// and named in the reply: { reopened, notClosed }.
// Operations AI too, only on Ilies's word (12 Dec 2026, lib/agentReopen.ts): { dates, instruction } - his words are the
// reason kept, and the owner's phone is told every time. No other Manager.
export const POST = withErrorHandling(async (req: NextRequest) => {
  const denied = await guard("MANAGER");
  if (denied) return denied;
  const user = await getCurrentUser();
  const agent = !!user && isReopenAgent(user);
  if (!user || (user.role !== "ADMIN" && !agent)) return NextResponse.json({ error: "Only an Admin can re-open a closed day" }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  const wordProblem = agent ? instructionError(body?.instruction) : null;
  if (wordProblem) return NextResponse.json({ error: wordProblem }, { status: 400 });
  const reason = agent ? instructionReason(body.instruction) : body?.reason;
  const problem = reopenInputError(body?.dates, reason);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });
  const out = await reopenClosedDays(body.dates, reason, { id: user.id, name: user.name }, agent ? AGENT_REOPEN_SOURCE : undefined);
  if (agent && out.reopened.length) void alertOwner(out.reopened).catch(() => {});
  return NextResponse.json(out);
});

async function alertOwner(days: string[]) {
  const owner = await prisma.user.findFirst({ where: { email: OWNER_EMAIL, active: true }, select: { id: true } });
  if (owner) await pushToUsers([owner.id], agentReopenAlert(days, randomUUID()), "high");
}
