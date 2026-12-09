// Fleetlog route guards (rules in ./access.ts). 401 without a login; 403 for everyone outside the rule - the
// coordinator, the yard, viewers, TIMESHEETS, DIRECTOR, ACCOUNTS (except their timesheets marks) and Operations AI.
import { NextResponse } from "next/server";
import { getCurrentUser, type AuthUser } from "../auth";
import { mayReadAccountsMarks, mayUseFleetlog } from "./access";

type Guarded = { denied: NextResponse } | { user: AuthUser };
const no = (status: number, error: string): Guarded => ({ denied: NextResponse.json({ error }, { status, headers: { "Cache-Control": "no-store" } }) });

export async function guardFleetlog(): Promise<Guarded> {
  const user = await getCurrentUser();
  if (!user) return no(401, "Not signed in");
  if (!mayUseFleetlog(user)) return no(403, "You don't have permission to do that");
  return { user };
}

export async function guardAccountsFleetlog(): Promise<Guarded> {
  const user = await getCurrentUser();
  if (!user) return no(401, "Not signed in");
  if (!mayReadAccountsMarks(user)) return no(403, "You don't have permission to do that");
  return { user };
}
