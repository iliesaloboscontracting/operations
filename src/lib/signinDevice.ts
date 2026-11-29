"use client";

// The crew sign-in phone's own memory (browser storage only): who they are, a device id, and since 2 Nov 2026 the
// travel pass a real sign-in gave them (lib/signin.ts makeTravelPass). Shared by /site/in/[code] and /site/in/travel.
import { useEffect, useRef } from "react";
import { passKeyFor } from "./myHours/rules";

export const ME_KEY = "lobos-signin-me";
export const DEVICE_KEY = "lobos-signin-device";
export const PASS_KEY = "lobos-travel-pass";
// My hours (30 Nov 2026): { pass, expires, who } from a supervisor-QR sign-in of this phone (lib/signin.ts makeHoursPass);
// `who` = lib/myHours/rules.ts passKeyFor(me) when it was saved, so a pass is only used for the person it was given for.
export const HOURS_KEY = "lobos-hours-pass";
export type HoursPass = { pass: string; expires: number; who: string };

// The phone's "my hours" pass for `me`, if it holds one that hasn't run out (the server checks it again every time).
export function hoursPass(me: unknown): HoursPass | null {
  const p = store<HoursPass>(HOURS_KEY);
  const who = passKeyFor(me);
  return p && typeof p.pass === "string" && typeof p.expires === "number" && p.expires > Date.now() && who && p.who === who ? p : null;
}
export function saveHoursPass(p: unknown, me: unknown) {
  const x = p as { pass?: unknown; expires?: unknown } | null;
  const who = passKeyFor(me);
  if (who && x && typeof x.pass === "string" && typeof x.expires === "number") store(HOURS_KEY, { pass: x.pass, expires: x.expires, who });
}
// "Not you?": the phone forgets who it was - its name, its travel pass and its "my hours" pass (30 Nov 2026).
export function forgetMe() {
  store(ME_KEY, null);
  store(PASS_KEY, null);
  store(HOURS_KEY, null);
}
// Claim a pass for `me` when the phone has none (or it runs out within 14 days): it only works once this phone has a
// supervisor-QR sign-in of that person in the last 14 days (a renewal, or a phone that lost its pass). Quiet - no error.
export async function claimHoursPass(me: unknown): Promise<HoursPass | null> {
  const have = hoursPass(me);
  if (!passKeyFor(me) || (have && have.expires - Date.now() > 14 * 86_400_000)) return have;
  try {
    const res = await fetch("/api/site/in/hours", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "CLAIM", deviceId: deviceId(), me }) });
    if (!res.ok) return have;
    saveHoursPass((await res.json()).hoursPass, me);
    return hoursPass(me);
  } catch {
    return have;
  }
}

export function store<T>(key: string, value?: T | null): T | null {
  try {
    if (value === null) localStorage.removeItem(key);
    else if (value !== undefined) localStorage.setItem(key, JSON.stringify(value));
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

// A new phone's id (MH-005, Ilies approved 30 Nov 2026): a random UUID where the browser has one (secure pages - the
// photos and ops addresses are https), else the old time + random mix. Ids already stored keep working as they are.
export function newDeviceId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  } catch { /* fall back */ }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}
export function deviceId() {
  let id = store<string>(DEVICE_KEY);
  if (!id) id = store(DEVICE_KEY, newDeviceId());
  return id ?? "";
}

export type Gps = { status: string; lat?: number; lng?: number; accuracy?: number };

// One quiet position (Accounts stage 2 rule): asked for once `when` is true (the browser asks permission the first
// time); `take()` waits at most 1.5 s for it, then goes without. A refusal never holds anything up. Never tracked.
export function useQuietGps(when: boolean) {
  const gps = useRef<Gps | null>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (!when || asked.current) return;
    asked.current = true;
    if (!("geolocation" in navigator)) { gps.current = { status: "UNAVAILABLE" }; return; }
    navigator.geolocation.getCurrentPosition(
      (p) => { gps.current = { status: "OK", lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }; },
      (e) => { gps.current = { status: e.code === 1 ? "DENIED" : e.code === 3 ? "TIMEOUT" : "UNAVAILABLE" }; },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 120_000 },
    );
  }, [when]);
  return async function take(): Promise<Gps> {
    for (let i = 0; i < 15 && !gps.current; i++) await new Promise((r) => setTimeout(r, 100));
    return gps.current ?? { status: "TIMEOUT" };
  };
}
