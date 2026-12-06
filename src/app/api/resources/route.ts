import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { guardOrCoordinator, getCurrentUser } from "@/lib/auth";
import { dayLimitInputError, pickResourceData, PAY_RATE_FIELDS } from "@/lib/resourceFields";
import { hireRegisterError } from "@/lib/hireServer";
import { withErrorHandling } from "@/lib/apiHandler";
import { toPublicResource } from "@/lib/serializeResource";
import { hireDateError } from "@/lib/dateRules";
import { formOffHireDay, offHiresByStatus } from "@/lib/offHire/rules";
import { recordOffHire } from "@/lib/offHire/store";
import { todaySydney } from "@/lib/today";
import { coordinatorHireWrite, toCoordinatorHire } from "@/lib/coordinatorHire";
import { toCoordinatorTile } from "@/lib/coordinatorBoard";
import { fullTimeInputError } from "@/lib/fullTime";
import { duplicateNameMessage, sameNamePerson } from "@/lib/personNames";

// GET /api/resources?type=PERSONNEL,EQUIPMENT&category=LABOUR
// Includes assignments (+ job) so the UI can show "where is it today".
// The COORDINATOR login (2 Nov 2026) gets the Hire register only (type=HIRE), in the money-free shape of
// lib/coordinatorHire.ts; any other register is refused to him.
export const GET = withErrorHandling(async (req: NextRequest) => {
  const denied = await guardOrCoordinator("VIEWER");
  if (denied) return denied;
  const type = req.nextUrl.searchParams.get("type");
  const category = req.nextUrl.searchParams.get("category");
  const user = await getCurrentUser();
  const coordinator = user?.role === "COORDINATOR";
  // The live board's Yard pool (Ilies, 6 Dec 2026: "Yes, Alex, live board"): with no type or category he gets every
  // active resource as a money-free board tile (lib/coordinatorBoard.ts toCoordinatorTile - names, kind, role, rego,
  // hire dates; never a rate, pay field, phone or note). A register by name stays refused, Hire aside.
  const boardPool = coordinator && !type && !category;
  if (coordinator && type !== "HIRE" && !boardPool) return NextResponse.json({ error: "You don't have permission to do that" }, { status: 403 });

  const resources = await prisma.resource.findMany({
    where: {
      active: true,
      ...(type ? { type: { in: type.split(",") } } : {}),
      ...(category ? { category } : {}),
    },
    orderBy: { name: "asc" },
    include: {
      assignments: {
        select: {
          id: true,
          job: { select: { id: true, title: true, date: true, shift: true } },
        },
      },
    },
  });

  if (boardPool) return NextResponse.json(resources.map((r) => toCoordinatorTile(r)));
  if (coordinator) return NextResponse.json(resources.map(toCoordinatorHire));
  for (const r of resources) toPublicResource(r, user?.role ?? null);

  return NextResponse.json(resources);
});

// POST /api/resources -> add a register item (the coordinator: a hire item, no money fields)
export const POST = withErrorHandling(async (req: NextRequest) => {
  const denied = await guardOrCoordinator("MANAGER");
  if (denied) return denied;
  const user = await getCurrentUser();
  const coordinator = user?.role === "COORDINATOR";
  let body = await req.json();
  if (coordinator) {
    const ok = coordinatorHireWrite(body && typeof body === "object" ? body : {}, null);
    if ("error" in ok) return NextResponse.json({ error: ok.error }, { status: ok.status });
    body = ok.body;
  }

  if (!body.name || !body.type) {
    return NextResponse.json(
      { error: "name and type are required" },
      { status: 400 }
    );
  }

  if (PAY_RATE_FIELDS.some((f) => f in body)) {
    if (user?.role !== "ADMIN") {
      return NextResponse.json({ error: "Only an admin can set pay rate details" }, { status: 403 });
    }
  }
  // Days-a-week limit (12 Nov 2026): Admin only, Labour register only; blank = no limit.
  const limitError = dayLimitInputError(body);
  if (limitError) return NextResponse.json({ error: limitError }, { status: 400 });
  if (body.maxDaysPerWeek != null && body.maxDaysPerWeek !== "") {
    if (user?.role !== "ADMIN") return NextResponse.json({ error: "Only an admin can set a days-a-week limit" }, { status: 403 });
    if (body.type !== "PERSONNEL") return NextResponse.json({ error: "A days-a-week limit is for people on the Labour register only." }, { status: 400 });
  }
  // Full-time (22 Nov 2026, lib/fullTime): Labour register only. Managers / Admins (the guard above); the coordinator's
  // body never carries it (coordinatorHireWrite refuses any non-hire field).
  if ("fullTime" in body) {
    const bad = fullTimeInputError(body.fullTime, String(body.type));
    if (bad) return NextResponse.json({ error: bad }, { status: 400 });
  }

  const data = pickResourceData(body) as Record<string, unknown>;
  // One active person per name on the Labour register (Ilies, 27 Nov 2026: "add the warning" - Chris.L was added twice).
  if (data.type === "PERSONNEL" && data.active !== false) {
    const people = await prisma.resource.findMany({ where: { type: "PERSONNEL", active: true }, select: { id: true, name: true } });
    const same = sameNamePerson(data.name, people);
    if (same) return NextResponse.json({ error: duplicateNameMessage(same.name), code: "DUPLICATE_NAME", existingId: same.id }, { status: 409 });
  }
  if (data.type !== "PERSONNEL") data.fullTime = false; // FT-003: only Labour-register people are ever full-time
  const hireError = hireDateError(data as Parameters<typeof hireDateError>[0]);
  if (hireError) return NextResponse.json({ error: hireError }, { status: 400 });
  const registerError = await hireRegisterError(data);
  if (registerError) return NextResponse.json({ error: registerError }, { status: 400 });
  // Added already off-hired (a late entry for gear that's gone back): its off-hire day is recorded the
  // way the Status box does it (5 Nov 2026) - the expected finish if that's passed, else today.
  const offHired = offHiresByStatus(null, data.hireStatus, { type: String(data.type), category: (data.category ?? null) as string | null });
  if (offHired) {
    Object.assign(data, { offHiredOn: formOffHireDay(data as Parameters<typeof formOffHireDay>[0], todaySydney()), offHiredBy: user?.name ?? null, offHiredAt: new Date() });
  }

  const resource = await prisma.resource.create({
    data: data as any,
  });
  if (offHired) await recordOffHire(prisma, resource.id, { action: "OFF_HIRED", day: resource.offHiredOn, ref: null, via: "ADDED", by: user?.name ?? "Operations" });

  return NextResponse.json(coordinator ? toCoordinatorHire(resource) : resource, { status: 201 });
});
