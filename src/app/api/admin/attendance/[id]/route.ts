import { prisma } from "@/lib/prisma";
import { jsonError, jsonOk } from "@/lib/http";
import { isObjectId } from "@/lib/object-id";
import { getAdminSession } from "@/lib/auth";
import { ATTENDANCE_INCLUDE, firstIssue, manualTimesSchema, resolveManualTimes } from "@/lib/manual-attendance";

type Params = { params: Promise<{ id: string }> };

// Corrects the check-in/out times of a record, e.g. to check out someone whose app stopped working.
// Works on app check-ins as well as on attendance an admin marked; the location stays as the app sent it.
export async function PATCH(request: Request, { params }: Params) {
  const admin = await getAdminSession();
  if (!admin) return jsonError("Unauthorized", 401);
  const { id } = await params;
  if (!isObjectId(id)) return jsonError("Attendance not found", 404);

  const body = await request.json().catch(() => null);
  const parsed = manualTimesSchema.safeParse(body);
  if (!parsed.success) return jsonError(firstIssue(parsed.error));
  const { checkIn, checkOut, projectId, note } = parsed.data;

  const existing = await prisma.attendance.findUnique({ where: { id }, select: { id: true, date: true } });
  if (!existing) return jsonError("Attendance not found", 404);

  const times = resolveManualTimes(existing.date, checkIn, checkOut);
  if ("error" in times) return jsonError(times.error);

  if (projectId) {
    const project = await prisma.project.findUnique({ where: { id: projectId }, select: { id: true } });
    if (!project) return jsonError("Project not found", 404);
  }

  const attendance = await prisma.attendance.update({
    where: { id },
    data: {
      checkInAt: times.checkInAt,
      checkOutAt: times.checkOutAt,
      // An admin-set check-out is not the 8 PM automatic one.
      autoCheckedOut: false,
      ...(projectId ? { projectId } : {}),
      adminId: admin.sub,
      adminName: admin.name,
      adminEditedAt: new Date(),
      ...(note !== undefined ? { adminNote: note } : {}),
    },
    include: ATTENDANCE_INCLUDE,
  });
  return jsonOk({ attendance });
}

// Removes attendance that an admin marked by mistake. App check-ins cannot be deleted here.
export async function DELETE(_request: Request, { params }: Params) {
  const admin = await getAdminSession();
  if (!admin) return jsonError("Unauthorized", 401);
  const { id } = await params;
  if (!isObjectId(id)) return jsonError("Attendance not found", 404);

  const existing = await prisma.attendance.findUnique({ where: { id }, select: { id: true, manualEntry: true } });
  if (!existing) return jsonError("Attendance not found", 404);
  if (!existing.manualEntry) return jsonError("Only attendance marked by an admin can be removed", 403);

  await prisma.attendance.delete({ where: { id } });
  return jsonOk({ ok: true });
}
