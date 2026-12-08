// Who may open a person's page and its routes (Ilies, 8 Dec 2026: "Admins + Managers"): a MANAGER or ADMIN login - never
// the Building Agent login (Operations AI: a MANAGER login known by its email - a person's address, emergency contact and
// ticket photos never go to any AI), the coordinator, directors, accounts' own login, the yard, timesheets or viewers.
import { NextResponse } from "next/server";
import { getCurrentUser, type AuthUser } from "../auth";
import { rankAtLeast } from "../roleRank";
import { isAgentLogin } from "./agent";

export async function guardPeople(): Promise<{ user: AuthUser } | { denied: NextResponse }> {
  const user = await getCurrentUser();
  if (!user) return { denied: NextResponse.json({ error: "Not signed in" }, { status: 401 }) };
  if (!rankAtLeast(user.role, "MANAGER") || isAgentLogin(user.email)) return { denied: NextResponse.json({ error: "You don't have permission to do that" }, { status: 403 }) };
  return { user };
}

export const reply = (x: unknown, status = 200) => NextResponse.json(x, { status, headers: { "Cache-Control": "private, no-store" } });
export function fileReply(bytes: Buffer, mime: string, name = "file") {
  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "Content-Type": mime,
      "Content-Disposition": `inline; filename="${name.replace(/[^\w .-]/g, "_").slice(0, 100)}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      // A sandboxed PDF won't open in Chrome, so only images get sandbox (PDFs: nothing may load or run either way).
      "Content-Security-Policy": mime.startsWith("image/") ? "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox" : "default-src 'none'; object-src 'none'; frame-ancestors 'self'",
    },
  });
}
