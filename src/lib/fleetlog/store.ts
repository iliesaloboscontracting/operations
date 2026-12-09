// Fleetlog (truck GPS), READ ONLY - reading trips in (the nightly pull and "Refresh now") and the marks beside the
// truck-QR sign-ins. Every Fleetlog call goes through ./client.ts (GET only, one host, allow-listed paths). Writes go
// ONLY to the Fleetlog* tables here - never a sign-in, timesheet, JobActual, hours or cost (constitution rule 5).
import { prisma } from "../prisma";
import { budgetLeft, FleetlogRefused, fleetlogGet, fleetlogSetup, realFleetlogFetch, type FleetlogBudget, type FleetlogErrorType, type FleetlogFetch, type FleetlogResult } from "./client";
import {
  addDays, autoMatch, FINAL_AFTER_MS, badgesFor, daysToPull, effectiveResource, listOf, MAX_429_RETRIES, MAX_PAGES, MATCH_TOLERANCE_MIN, MONTHLY_CAP, NIGHTLY_HOUR,
  NOT_OURS, PAGE_LIMIT, readTrips, readVehicle, REFRESH_GAP_MS, REQUESTS_PER_RUN, RETRY_WAIT_MS, sydneyClock, sydneyDay, sydneyDayBounds, sydneyHour,
  sydneyMoment, type FleetlogBadge, type FlTrip, type FlVehicle,
} from "./rules";

export type PullDeps = { fetchImpl: FleetlogFetch; env: Record<string, string | undefined>; sleep: (ms: number) => Promise<void>; now: () => Date };
const realDeps = (): PullDeps => ({ fetchImpl: realFleetlogFetch, env: process.env, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), now: () => new Date() });

// One pull at a time, across hot reloads.
const g = globalThis as unknown as { fleetlogState?: { running: boolean; lastNightlyAttempt: number } };
const state = (g.fleetlogState ??= { running: false, lastNightlyAttempt: 0 });

export type PullResult =
  | { ok: true; runId: string; days: string[]; trips: number; requests: number }
  | { ok: false; type: FleetlogErrorType | "BUSY"; runId?: string; requests?: number };
type AfterRequest = () => Promise<void>;

// This Sydney month's requests so far (every run's own count).
export async function monthRequests(now = new Date()): Promise<number> {
  const first = sydneyMoment(`${sydneyDay(now).slice(0, 7)}-01`, 0, 0, 0);
  const r = await prisma.fleetlogRun.aggregate({ where: { startedAt: { gte: first } }, _sum: { requests: true } });
  return r._sum.requests ?? 0;
}

// A list read, page by page (limit 100, offset), waiting and resending on 429 (at most twice per page).
async function readAll(path: "vehicles" | "trips", query: Record<string, string | number | boolean | undefined>, budget: FleetlogBudget, deps: PullDeps, afterRequest: AfterRequest): Promise<{ ok: true; items: unknown[] } | { ok: false; type: FleetlogErrorType }> {
  const items: unknown[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    let res: FleetlogResult<unknown> | null = null;
    for (let attempt = 0; attempt <= MAX_429_RETRIES; attempt++) {
      res = await fleetlogGet<unknown>(path, { ...query, limit: PAGE_LIMIT, offset: page * PAGE_LIMIT }, { fetchImpl: deps.fetchImpl, env: deps.env, budget });
      await afterRequest(); // FL-008: the month's count is right even if the server stops part way
      if (res.ok || res.type !== "RATE_LIMITED" || attempt === MAX_429_RETRIES || !budgetLeft(budget)) break;
      await deps.sleep(RETRY_WAIT_MS);
    }
    if (!res || !res.ok) return { ok: false, type: res ? res.type : "NETWORK" };
    const list = listOf(res.data);
    if (!list) return { ok: false, type: "BAD_RESPONSE" };
    items.push(...list);
    if (list.length < PAGE_LIMIT) return { ok: true, items };
  }
  return { ok: true, items }; // MAX_PAGES reached - kept what was read
}

async function saveVehicles(vs: FlVehicle[], at: Date) {
  const trucks = await prisma.resource.findMany({ where: { type: "VEHICLE", active: true }, select: { id: true, identifier: true, name: true } });
  for (const v of vs) {
    const auto = autoMatch(v, trucks);
    await prisma.fleetlogVehicle.upsert({
      where: { fleetlogId: v.fleetlogId },
      create: { fleetlogId: v.fleetlogId, name: v.name, licence: v.licence, autoResourceId: auto, lastSeenAt: at },
      update: { name: v.name, licence: v.licence, autoResourceId: auto, lastSeenAt: at },
    });
  }
}

async function saveTrips(ts: FlTrip[]) {
  for (const t of ts) {
    const data = { fleetlogVehicleId: t.fleetlogVehicleId, startAt: t.startAt, endAt: t.endAt, finished: t.finished, startAddress: t.startAddress, endAddress: t.endAddress, distanceKm: t.distanceKm, driveSeconds: t.driveSeconds, idleSeconds: t.idleSeconds };
    await prisma.fleetlogTrip.upsert({ where: { fleetlogId: t.fleetlogId }, create: { fleetlogId: t.fleetlogId, ...data }, update: data });
  }
}

// Read Fleetlog's vehicles, then each day's trips. Idempotent: vehicles and trips are upserted by Fleetlog's own ids.
export async function pullFleetlog(
  who: { kind: "NIGHTLY" | "REFRESH"; byId?: string | null; byName?: string | null },
  days: string[],
  deps: PullDeps = realDeps(),
): Promise<PullResult> {
  const setup = fleetlogSetup(deps.env);
  if (!setup.ok) return { ok: false, type: setup.reason }; // OFF / not set up: no call, no run
  if (state.running) return { ok: false, type: "BUSY" };
  state.running = true;
  const budget: FleetlogBudget = { used: 0, perRun: REQUESTS_PER_RUN, monthUsed: 0, monthCap: MONTHLY_CAP };
  let runId: string | undefined;
  try {
    budget.monthUsed = await monthRequests(deps.now());
    const run = await prisma.fleetlogRun.create({ data: { kind: who.kind, byId: who.byId ?? null, byName: who.byName ?? null, outcome: "RUNNING" } });
    runId = run.id;
    const done: string[] = [];
    let trips = 0, unreadable = 0;
    // FL-008: the run's request count is saved after every request.
    const saveCount: AfterRequest = async () => { await prisma.fleetlogRun.update({ where: { id: run.id }, data: { requests: budget.used } }); };
    const finish = async (outcome: "OK" | "FAILED", errorType: string | null) =>
      prisma.fleetlogRun.update({ where: { id: run.id }, data: { outcome, errorType, requests: budget.used, trips, days: done.join(","), finishedAt: deps.now() } });

    const vs = await readAll("vehicles", { order: "asc", order_by: "id" }, budget, deps, saveCount);
    if (!vs.ok) { await finish("FAILED", vs.type); return { ok: false, type: vs.type, runId, requests: budget.used }; }
    await saveVehicles(vs.items.map(readVehicle).filter((v): v is FlVehicle => !!v), deps.now());

    for (const day of days) {
      const b = sydneyDayBounds(day);
      const ts = await readAll("trips", { from_datetime: b.from, to_datetime: b.to, order: "asc", order_by: "start_datetime" }, budget, deps, saveCount);
      if (!ts.ok) { await finish("FAILED", ts.type); return { ok: false, type: ts.type, runId, requests: budget.used }; }
      const { trips: read, unreadable: bad } = readTrips(ts.items);
      await saveTrips(read);
      trips += read.length;
      unreadable += bad;
      const at = deps.now();
      // FL-001: a day with rows that couldn't be read is never complete (and never shows "No Fleetlog trips").
      const complete = bad === 0 && at.getTime() > b.endMs + FINAL_AFTER_MS; // FL-002: final only when read 24 h after it ended
      const prev = await prisma.fleetlogDay.findUnique({ where: { day } });
      const keepComplete = bad === 0 && !!prev?.complete;
      await prisma.fleetlogDay.upsert({ where: { day }, create: { day, pulledAt: at, trips: read.length, complete, unreadable: bad }, update: { pulledAt: at, trips: read.length, complete: complete || keepComplete, unreadable: bad } });
      done.push(day);
    }
    await finish("OK", unreadable > 0 ? "UNREADABLE_ROWS" : null);
    return { ok: true, runId, days: done, trips, requests: budget.used };
  } catch (e) {
    // Only the error's NAME - a message could hold anything.
    // FL-008: a refusal in code (a write / path / query off the list) has its own type.
    const type: FleetlogErrorType = e instanceof FleetlogRefused ? "REFUSED" : "NETWORK";
    if (runId) await prisma.fleetlogRun.update({ where: { id: runId }, data: { outcome: "FAILED", errorType: type === "REFUSED" ? "REFUSED" : e instanceof Error ? e.name.slice(0, 40) : "Error", requests: budget.used, finishedAt: deps.now() } }).catch(() => {});
    return { ok: false, type, runId, requests: budget.used };
  } finally {
    state.running = false;
  }
}

async function completeDays(today: string) {
  const rows = await prisma.fleetlogDay.findMany({ where: { day: { gte: addDays(today, -10) }, complete: true }, select: { day: true } });
  return new Set(rows.map((r) => r.day));
}

// The nightly read (instrumentation tick): from 3am Sydney, once a day - yesterday and the day before always (FL-002),
// plus any of the days before that not yet final. A failed attempt waits 30 minutes. OFF (no token / FLEETLOG=off): nothing.
export async function nightlyFleetlogPull(deps: PullDeps = realDeps()) {
  if (!fleetlogSetup(deps.env).ok) return null;
  const now = deps.now();
  if (sydneyHour(now) < NIGHTLY_HOUR) return null;
  if (now.getTime() - state.lastNightlyAttempt < 30 * 60_000) return null;
  const today = sydneyDay(now);
  const since = sydneyMoment(today, 0, 0, 0);
  const okToday = await prisma.fleetlogRun.findFirst({ where: { kind: "NIGHTLY", outcome: "OK", startedAt: { gte: since } }, select: { id: true } });
  if (okToday) return null;
  const days = daysToPull(today, await completeDays(today), { includeToday: false });
  if (!days.length) return null;
  state.lastNightlyAttempt = now.getTime();
  const r = await pullFleetlog({ kind: "NIGHTLY" }, days, deps);
  if (!r.ok && r.type !== "BUSY") console.error("fleetlog nightly", r.type); // the type only
  return r;
}

// "Refresh now" (Managers / Admins, never Operations AI - the route's guard): today so far plus any recent day not
// read in full; at most every 15 minutes (any Refresh, by anyone).
export async function refreshFleetlog(user: { id: string; name: string }, deps: PullDeps = realDeps()): Promise<PullResult | { ok: false; type: "TOO_SOON"; nextAt: string }> {
  const s = fleetlogSetup(deps.env);
  if (!s.ok) return { ok: false, type: s.reason };
  const now = deps.now();
  const last = await prisma.fleetlogRun.findFirst({ where: { kind: "REFRESH" }, orderBy: { startedAt: "desc" }, select: { startedAt: true } });
  if (last && now.getTime() - last.startedAt.getTime() < REFRESH_GAP_MS) return { ok: false, type: "TOO_SOON", nextAt: new Date(last.startedAt.getTime() + REFRESH_GAP_MS).toISOString() };
  const today = sydneyDay(now);
  return pullFleetlog({ kind: "REFRESH", byId: user.id, byName: user.name }, daysToPull(today, await completeDays(today), { includeToday: true }), deps);
}

// ---------- the marks beside the sign-ins (read only) ----------
// Every truck-QR / truck sign-in (place VEHICLE) from `from` to `to` (Sydney dates), not removed or rejected, whose truck
// is linked to a Fleetlog vehicle and whose day has been read in -> its mark. Anything else gets no mark.
export async function badgesForRange(from: string, to: string): Promise<Record<string, FleetlogBadge>> {
  const out: Record<string, FleetlogBadge> = {};
  const signIns = await prisma.siteAttendance.findMany({
    where: { place: "VEHICLE", vehicleId: { not: null }, date: { gte: from, lte: to }, removedAt: null, status: { not: "REJECTED" } },
    select: { id: true, vehicleId: true, date: true, signInAt: true, signOutAt: true },
  });
  if (!signIns.length) return out;
  const dayRows = await prisma.fleetlogDay.findMany({ where: { day: { gte: from, lte: to } }, select: { day: true, unreadable: true } });
  const pulled = new Set(dayRows.map((d) => d.day));
  const unclearDays = new Set(dayRows.filter((d) => d.unreadable > 0).map((d) => d.day));
  const vehicles = await prisma.fleetlogVehicle.findMany({ select: { fleetlogId: true, autoResourceId: true, overrideResourceId: true } });
  const flFor = new Map<string, number[]>();
  for (const v of vehicles) {
    const r = effectiveResource(v);
    if (r) flFor.set(r, [...(flFor.get(r) ?? []), v.fleetlogId]);
  }
  const fromMs = sydneyDayBounds(from).startMs, toMs = sydneyDayBounds(to).endMs;
  const ids = [...new Set([...flFor.values()].flat())];
  const trips = ids.length
    ? await prisma.fleetlogTrip.findMany({ where: { fleetlogVehicleId: { in: ids }, startAt: { gte: new Date(fromMs - 86_400_000), lte: new Date(toMs + 86_400_000) } }, select: { fleetlogVehicleId: true, startAt: true, endAt: true } })
    : [];
  const groups = new Map<string, typeof signIns>();
  for (const s of signIns) {
    const k = `${s.vehicleId}|${s.date}`;
    groups.set(k, [...(groups.get(k) ?? []), s]);
  }
  const tol = MATCH_TOLERANCE_MIN * 60_000;
  for (const [k, group] of groups) {
    const [vehicleId, day] = k.split("|");
    const fl = flFor.get(vehicleId);
    if (!fl || !pulled.has(day)) continue;
    const b = sydneyDayBounds(day);
    const lastOut = Math.max(b.endMs, ...group.map((s) => (s.signOutAt ?? new Date(0)).getTime()));
    const winStart = Math.min(b.startMs, ...group.map((s) => s.signInAt.getTime())) - tol, winEnd = lastOut + tol;
    const theirs = trips.filter((t) => fl.includes(t.fleetlogVehicleId) && (t.endAt ?? t.startAt).getTime() >= winStart && t.startAt.getTime() <= winEnd);
    for (const [id, badge] of badgesFor(group, theirs, new Date(b.endMs), MATCH_TOLERANCE_MIN, unclearDays.has(day))) out[id] = badge;
  }
  return out;
}

// ---------- the panel (Managers / Admins) ----------
export async function fleetlogStatus(now = new Date()) {
  const s = fleetlogSetup();
  const [lastRun, lastOk, used, vehicles, trucks, unclear] = await Promise.all([
    prisma.fleetlogRun.findFirst({ orderBy: { startedAt: "desc" } }),
    prisma.fleetlogRun.findFirst({ where: { outcome: "OK" }, orderBy: { startedAt: "desc" }, select: { startedAt: true, kind: true } }),
    monthRequests(now),
    prisma.fleetlogVehicle.findMany({ orderBy: { name: "asc" } }),
    prisma.resource.findMany({ where: { type: "VEHICLE", active: true }, select: { id: true, name: true, identifier: true, ownership: true }, orderBy: { name: "asc" } }),
    prisma.fleetlogDay.findMany({ where: { unreadable: { gt: 0 }, day: { gte: addDays(sydneyDay(now), -14) } }, orderBy: { day: "desc" }, select: { day: true, unreadable: true } }),
  ]);
  const truckName = new Map(trucks.map((t) => [t.id, t.name]));
  const linked = new Set(vehicles.map(effectiveResource).filter((x): x is string => !!x));
  return {
    connection: !s.ok ? (s.reason === "OFF" ? "OFF" : "NOT_SET_UP") : lastRun?.outcome === "FAILED" ? "ERROR" : lastRun ? "OK" : "NOT_READ_YET",
    lastRun: lastRun ? { kind: lastRun.kind, by: lastRun.byName, at: lastRun.startedAt.toISOString(), outcome: lastRun.outcome, errorType: lastRun.errorType, requests: lastRun.requests, days: lastRun.days ? lastRun.days.split(",") : [] } : null,
    lastOkAt: lastOk?.startedAt.toISOString() ?? null,
    monthRequests: used, monthCap: MONTHLY_CAP, fleetlogMonthlyLimit: 5000,
    // FL-001: days in the last 2 weeks where Fleetlog sent rows that couldn't be read.
    unreadable: { rows: unclear.reduce((n, d) => n + d.unreadable, 0), days: unclear.map((d) => d.day) },
    vehicles: vehicles.map((v) => {
      const r = effectiveResource(v);
      return {
        fleetlogId: v.fleetlogId, name: v.name, licence: v.licence,
        override: v.overrideResourceId, // FL-006: sent back with a change, so it only applies to what was seen
        truckId: r, truckName: r ? truckName.get(r) ?? "(not an active truck)" : null,
        how: v.overrideResourceId === NOT_OURS ? "NOT_OURS" : v.overrideResourceId ? "OFFICE" : v.autoResourceId ? "REGO" : "NONE",
      };
    }),
    // Our own (OWNED) trucks no Fleetlog vehicle is linked to.
    trucksNotLinked: trucks.filter((t) => t.ownership === "OWNED" && !linked.has(t.id)).map((t) => ({ id: t.id, name: t.name })),
    trucks: trucks.map((t) => ({ id: t.id, name: t.name })),
  };
}

// A day's trips per truck (the panel). Times as Sydney clock times; addresses as Fleetlog gave them (Managers /
// Admins only); no coordinates are kept anywhere.
export async function tripsForDay(day: string) {
  const b = sydneyDayBounds(day);
  const [trips, vehicles, pulled] = await Promise.all([
    prisma.fleetlogTrip.findMany({ where: { startAt: { gte: new Date(b.startMs), lte: new Date(b.endMs) } }, orderBy: { startAt: "asc" } }),
    prisma.fleetlogVehicle.findMany(),
    prisma.fleetlogDay.findUnique({ where: { day } }),
  ]);
  const trucks = await prisma.resource.findMany({ where: { id: { in: vehicles.map(effectiveResource).filter((x): x is string => !!x) } }, select: { id: true, name: true } });
  const truckName = new Map(trucks.map((t) => [t.id, t.name]));
  const byVehicle = new Map<number, typeof trips>();
  for (const t of trips) byVehicle.set(t.fleetlogVehicleId, [...(byVehicle.get(t.fleetlogVehicleId) ?? []), t]);
  return {
    day, read: !!pulled, complete: !!pulled?.complete, readAt: pulled?.pulledAt.toISOString() ?? null, unreadable: pulled?.unreadable ?? 0,
    vehicles: [...byVehicle.entries()].map(([fid, ts]) => {
      const v = vehicles.find((x) => x.fleetlogId === fid);
      const r = v ? effectiveResource(v) : null;
      return {
        fleetlogId: fid, name: v?.name ?? `Vehicle ${fid}`, truck: r ? truckName.get(r) ?? null : null,
        trips: ts.map((t) => ({
          on: sydneyClock(t.startAt), off: t.endAt ? sydneyClock(t.endAt) : null, from: t.startAddress, to: t.endAddress,
          km: t.distanceKm != null ? Math.round(t.distanceKm * 10) / 10 : null,
          driveMin: t.driveSeconds != null ? Math.round(t.driveSeconds / 60) : null, idleMin: t.idleSeconds != null ? Math.round(t.idleSeconds / 60) : null,
          finished: t.finished,
        })),
      };
    }).sort((a, b2) => (a.truck ?? a.name).localeCompare(b2.truck ?? b2.name)),
  };
}

// The office links a Fleetlog vehicle to one of our trucks (or "not ours", or back to automatic = null). Kept in
// FleetlogVehicleEvent. Changes only the Fleetlog* tables. FL-006: conditional on the link the person SAW (`seen` - the
// vehicle's overrideResourceId on their screen): if someone changed it since, nothing is written -> 409.
export const VEHICLE_CHANGED = "This vehicle just changed - look again and choose.";
export async function setVehicleTruck(fleetlogId: number, choice: string | null, seen: string | null, by: { id: string; name: string }) {
  const v = await prisma.fleetlogVehicle.findUnique({ where: { fleetlogId } });
  if (!v) return { ok: false as const, status: 404, error: "No such Fleetlog vehicle." };
  if (choice && choice !== NOT_OURS) {
    const t = await prisma.resource.findUnique({ where: { id: choice }, select: { type: true, active: true } });
    if (!t || t.type !== "VEHICLE" || !t.active) return { ok: false as const, status: 400, error: "Pick one of our trucks." };
  }
  if ((v.overrideResourceId ?? null) !== (seen ?? null)) return { ok: false as const, status: 409, error: VEHICLE_CHANGED };
  if ((seen ?? null) === (choice ?? null)) return { ok: true as const, changed: false };
  const written = await prisma.$transaction(async (tx) => {
    // The write itself carries the condition, so two people choosing at once can't both win.
    const r = await tx.fleetlogVehicle.updateMany({ where: { fleetlogId, overrideResourceId: seen }, data: { overrideResourceId: choice, overrideBy: by.name, overrideAt: new Date() } });
    if (r.count !== 1) return false;
    await tx.fleetlogVehicleEvent.create({ data: { fleetlogVehicle: fleetlogId, before: seen, after: choice, by: by.name, byId: by.id } });
    return true;
  });
  if (!written) return { ok: false as const, status: 409, error: VEHICLE_CHANGED };
  return { ok: true as const, changed: true };
}

