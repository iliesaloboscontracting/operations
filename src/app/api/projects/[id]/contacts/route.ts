import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser, guardOrCoordinator } from "@/lib/auth";
import { recordChanges } from "@/lib/history/store";
import { withErrorHandling } from "@/lib/apiHandler";
import { pickContact } from "@/lib/pickContact";
import { CONTACT_TEXT_KEYS, moneyError, moneyProblems } from "@/lib/projectFile";

// POST /api/projects/:id/contacts { name, company, role, phone, email, visibleTo, source }
// Adds an external contact (client, builder, consultant) to a project. Lobos
// staff aren't added here - they come from the Personnel register.
export const POST = withErrorHandling(async (
  req: NextRequest,
  { params: paramsP }: { params: Promise<{ id: string }> }
) => {
  const params = await paramsP;
  // The coordinator adds and changes project contacts too (10 Dec 2026, Ilies: "alter and change projects"); removing one
  // stays a Manager's.
  const denied = await guardOrCoordinator("MANAGER");
  if (denied) return denied;
  const data = pickContact(await req.json());
  if (!data.name) return NextResponse.json({ error: "A contact needs a name." }, { status: 400 });
  const problems = moneyProblems(data, CONTACT_TEXT_KEYS);
  if (problems.length) return NextResponse.json({ error: moneyError(problems) }, { status: 422 });

  const project = await prisma.project.findUnique({ where: { id: params.id }, select: { id: true } });
  if (!project) return NextResponse.json({ error: "That project doesn't exist anymore." }, { status: 404 });

  // AB-009 (10 Dec 2026): an added contact goes in the contact's history with who added it (the owner's alerts read it
  // for the coordinator's adds) - in one transaction with the add.
  const by = await getCurrentUser();
  const contact = await prisma.$transaction(async (tx) => {
    const row = await tx.projectContact.create({ data: { ...(data as { name: string }), projectId: params.id } });
    await recordChanges(tx, "ProjectContact", row.id, null, row, { by, source: "Project contact (add)" }, ["name", "company", "role", "phone", "email", "visibleTo", "source"]);
    return row;
  });
  return NextResponse.json(contact, { status: 201 });
});
