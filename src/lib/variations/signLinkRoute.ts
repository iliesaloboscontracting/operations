// What the "Send to client to sign" routes share (16 Dec 2026): the address a link is shared as, the client page's
// requests-a-minute limits (per link and per address), and the capped body.
import type { NextRequest } from "next/server";
import { hit } from "../myHours/rules";
import { draftReply } from "./draftRoute";
import { hashOf } from "./signLinks";
import { CLIENT_TOO_FAST, SIGN_LINK_LIMITS } from "./signLinkRules";

// The address the client opens: the photos address (SITE_BASE_URL - the office's own address is behind Cloudflare Access,
// so a client couldn't open it), else this server's.
export const vsignUrl = (req: NextRequest, secret: string) => `${(process.env.SITE_BASE_URL || req.nextUrl.origin).replace(/\/+$/, "")}/site/vsign/${secret}`;

// In memory; a restart forgets it. Keyed by the link's hash (never the secret) and by cf-connecting-ip.
const g = globalThis as unknown as { __vsignHits?: Map<string, { n: number; at: number }> };
const hits = (g.__vsignHits ??= new Map());
export function clientTooFast(kind: "read" | "write", secret: string, ip: string | null) {
  const perLink = kind === "read" ? SIGN_LINK_LIMITS.readsPerMinute : SIGN_LINK_LIMITS.writesPerMinute;
  const perIp = kind === "read" ? SIGN_LINK_LIMITS.ipReadsPerMinute : SIGN_LINK_LIMITS.ipWritesPerMinute;
  const okLink = hit(hits, `${kind}:L:${hashOf(secret).slice(0, 32)}`, perLink);
  const okIp = hit(hits, `${kind}:I:${ip ?? "none"}`, perIp);
  return okLink && okIp ? null : draftReply({ error: CLIENT_TOO_FAST }, 429);
}
