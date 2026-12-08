import { NextRequest, NextResponse } from "next/server";
import { guardSiteDocs } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { isAgent } from "@/lib/siteDocs/office";
import { signedSwms } from "@/lib/siteDocs/signedSwmsStore";

// GET -> "Export signed SWMS" (Ilies, 8 Dec 2026: "if or when i need to export it i can and its signed"): the SWMS PDF
// as uploaded with "Worker sign-on record" pages added at the end - who issued it in Operations, then each person's
// name, company / trade, role, finger signature, Sydney date and time and who ran the sign-on. Any version (current or
// superseded). A download (attachment), built on request, never stored. Managers, Admins and the coordinator; never
// the Building Agent login (it never sees a signature - 403).
export const GET = withErrorHandling(async (_req: NextRequest, { params: paramsP }: { params: Promise<{ id: string }> }) => {
  const g = await guardSiteDocs();
  if ("denied" in g) return g.denied;
  if (isAgent(g.user)) return NextResponse.json({ error: "Signatures aren't shown to this login." }, { status: 403 });
  const out = await signedSwms((await paramsP).id, g.user.name);
  if (!out) return NextResponse.json({ error: "not found" }, { status: 404 });
  if ("error" in out) return NextResponse.json({ error: out.error }, { status: 422 });
  return new NextResponse(new Uint8Array(out.bytes), {
    headers: {
      "Content-Type": "application/pdf", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store",
      "Content-Disposition": `attachment; filename="${out.name.replace(/"/g, "")}"`,
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'self'", "Cross-Origin-Resource-Policy": "same-origin", "Referrer-Policy": "no-referrer",
    },
  });
});
