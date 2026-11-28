// POST /api/relay/estimating-intake - the Estimating intake relay (28 Nov 2026, Ilies: "build the relay, option 1";
// Estimating finding TREG-03; runbook docs/relay/ESTIMATING-INTAKE-RELAY.md). The weekday e-mail check on Ilies's laptop
// sends one short tender record here; it goes on, unchanged, to Lobos Estimating's POST /api/tenders/intake on
// 127.0.0.1 with the intake key. POST only (Next answers 405 to every other method - no GET is exported).
//
// No app session: the middleware lets exactly this path through for POST (after its cross-site check). Instead, in order:
//   1. on only when INTAKE_RELAY isn't "off" and RELAY_LAPTOP_TOKEN_SHA256 + ESTIMATING_INTAKE_SECRET + RELAY_ACCESS_AUD
//      are set (503);
//   2. the request came through Cloudflare Access (cf-access-jwt-assertion present - NOT signature-checked: that needs a
//      new outbound host; accepted because the app binds 127.0.0.1 behind the tunnel) (401), and IR-002 through the
//      relay's own Access app: the JWT payload's aud includes RELAY_ACCESS_AUD (401 WRONG_ACCESS_APP);
//   3. the laptop's own token, x-lobos-laptop, sha256 compared in constant time (401);
//   4. application/json, at most 16 KB, one JSON object (415 / 413 / 400);
//   5. at most 20 records a minute and 200 a Sydney day, counted from IntakeRelayCall (429);
//   6. IR-008: the laptop is still there when its turn comes (else CLIENT_GONE, nothing sent, not counted to the caps).
// IR-003: the first wrong laptop token / wrong Access app of each Sydney day pushes the owner's phone (store.ts).
// Every forwarded and refused call is logged (lib/intakeRelay/store.ts) - never the body, the token or a header value.
import { NextRequest, NextResponse } from "next/server";
import { oneAtATime } from "@/lib/uploadCaps";
import {
  MAX_BODY_BYTES, REFUSAL, accessAudMatches, capReason, checkRecord, hasAccessHeader, isJsonType, readCapped, relayConfig, sourceIp, tokenMatches,
  type Reason,
} from "@/lib/intakeRelay/rules";
import { forwardRecord } from "@/lib/intakeRelay/forward";
import { logRefused, logSent, sentCounts } from "@/lib/intakeRelay/store";

export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };

async function refuse(reason: Reason, ip: string | null) {
  const { status, error } = REFUSAL[reason];
  await logRefused(reason, status, ip);
  return NextResponse.json({ error }, { status, headers: NO_STORE });
}

export async function POST(req: NextRequest) {
  const ip = sourceIp(req.headers.get("cf-connecting-ip"));
  const cfg = relayConfig(process.env);
  if (!cfg.on) return refuse("OFF", ip); // off = no upstream call at all
  const access = req.headers.get("cf-access-jwt-assertion");
  if (!hasAccessHeader(access)) return refuse("NO_ACCESS_HEADER", ip);
  if (!accessAudMatches(access as string, cfg.accessAud)) return refuse("WRONG_ACCESS_APP", ip);
  if (!tokenMatches(req.headers.get("x-lobos-laptop"), cfg.tokenSha256)) return refuse("BAD_TOKEN", ip);
  if (!isJsonType(req.headers.get("content-type"))) return refuse("NOT_JSON_TYPE", ip);
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return refuse("TOO_LARGE", ip);
  const body = await readCapped(req.body, MAX_BODY_BYTES);
  if (!body.ok) return refuse(body.reason, ip);
  const bad = checkRecord(body.text);
  if (bad) return refuse(bad, ip);

  // One record at a time: the count, the upstream call and its log row together, so parallel calls can't all pass the cap.
  return oneAtATime("intake-relay", async () => {
    // IR-008: the laptop gave up (timeout / hang-up) while an earlier record was in flight - don't send this one.
    if (req.signal.aborted) return refuse("CLIENT_GONE", ip);
    const cap = capReason(await sentCounts());
    if (cap) return refuse(cap, ip);
    const out = await forwardRecord(body.text, cfg);
    if (!out.ok) {
      const { status, error } = REFUSAL[out.reason];
      await logSent("UPSTREAM_ERROR", status, out.reason, ip, out.code);
      return NextResponse.json({ error }, { status, headers: NO_STORE });
    }
    await logSent("FORWARDED", out.status, null, ip);
    return NextResponse.json(out.json, { status: out.status, headers: NO_STORE });
  });
}
