// Who may add / change / cancel / restore a calendar event: Managers, Admins and the coordinator (lib/calendarEvents/
// rules.ts mayEditEvents) - the routes' one door. Never by loosening guard() itself.
import { NextResponse } from "next/server";
import { getCurrentUser, type AuthUser } from "../auth";
import { mayEditEvents } from "./rules";

export async function guardEventEditor(): Promise<{ denied: NextResponse } | { user: AuthUser }> {
  const user = await getCurrentUser();
  if (!user) return { denied: NextResponse.json({ error: "Not signed in" }, { status: 401 }) };
  if (!mayEditEvents(user.role)) return { denied: NextResponse.json({ error: "Only Managers, Admins and the coordinator add or change calendar events." }, { status: 403 }) };
  return { user };
}
