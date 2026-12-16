import { prisma } from "@/lib/prisma";
import { jsonError, jsonOk } from "@/lib/http";
import { isObjectId } from "@/lib/object-id";
import { todayPK } from "@/lib/datetime";
import { closeOverdueAttendance } from "@/lib/attendance";
import { getAdminSession } from "@/lib/auth";
import {
  ATTENDANCE_INCLUDE,
  firstIssue,
  markAttendanceSchema,
  resolveManualTimes,
} from "@/lib/manual-attendance";

export async function GET(request: Request) {
  await closeOverdueAttendance();
  const { searchParams } = new URL(request.url);
  const date = searchParams.get("date") || todayPK();
  const projectId = searchParams.get("projectId") || undefined;
  const employeeId = searchParams.get("employeeId") || undefined;
  if ((projectId && !isObjectId(projectId)) || (employeeId && !isObjectId(employeeId))) {
    return jsonError("Invalid filter");
  }

  const [records, employees] = await Promise.all([
    prisma.attendance.findMany({
      where: {
        date,
        ...(projectId ? { projectId } : {}),
        ...(employeeId ? { employeeId } : {}),
      },
      include: ATTENDANCE_INCLUDE,
      orderBy: { checkInAt: "asc" },
    }),
    prisma.employee.findMany({
      where: { status: "ACTIVE" },
      select: { id: true, name: true, designation: true, employeeCode: true, phone: true },
      orderBy: { name: "asc" },
    }),
  ]);

  const presentIds = new Set(records.map((r) => r.employeeId));
  const absent = employeeId
    ? []
    : employees.filter((e) => !presentIds.has(e.id));

  return jsonOk({
    date,
    records,
    absent,
    summary: {
      present: records.length,
      checkedOut: records.filter((r) => r.checkOutAt).length,
      onDuty: records.filter((r) => !r.checkOutAt).length,
      absent: absent.length,
    },
  });
}

// Marks attendance for an employee who could not use the staff app (no check-in exists for that day yet).
export async function POST(request: Request) {
  const admin = await getAdminSession();
  if (!admin) return jsonError("Unauthorized", 401);

  const body = await request.json().catch(() => null);
  const parsed = markAttendanceSchema.safeParse(body);
  if (!parsed.success) return jsonError(firstIssue(parsed.error));
  const { employeeId, date, checkIn, checkOut, projectId, note } = parsed.data;

  const times = resolveManualTimes(date, checkIn, checkOut);
  if ("error" in times) return jsonError(times.error);

  const employee = await prisma.employee.findUnique({
    where: { id: employeeId },
    select: { id: true, status: true, assignments: { select: { projectId: true }, take: 1 } },
  });
  if (!employee) return jsonError("Employee not found", 404);
  if (employee.status !== "ACTIVE") return jsonError("This employee is not active");

  if (projectId) {
    const project = await prisma.project.findUnique({ where: { id: projectId }, select: { id: true } });
    if (!project) return jsonError("Project not found", 404);
  }

  const existing = await prisma.attendance.findUnique({
    where: { employeeId_date: { employeeId, date } },
    select: { id: true },
  });
  if (existing) return jsonError("Attendance is already marked for this day. Edit it instead.", 409);

  try {
    const attendance = await prisma.attendance.create({
      data: {
        employeeId,
        date,
        // Same default as the app's check-in: the employee's first assigned project.
        projectId: projectId || employee.assignments[0]?.projectId || null,
        checkInAt: times.checkInAt,
        checkOutAt: times.checkOutAt,
        autoCheckedOut: false,
        checkInLocationStatus: "MANUAL",
        manualEntry: true,
        adminId: admin.sub,
        adminName: admin.name,
        adminEditedAt: new Date(),
        adminNote: note ?? null,
      },
      include: ATTENDANCE_INCLUDE,
    });
    return jsonOk({ attendance }, 201);
  } catch (error) {
    // Two admins marking the same person at once: the unique (employeeId, date) index refuses the second.
    if ((error as { code?: string }).code === "P2002") {
      return jsonError("Attendance is already marked for this day. Edit it instead.", 409);
    }
    console.error("POST /api/admin/attendance failed", error instanceof Error ? error.message : error);
    return jsonError("Could not mark attendance", 500);
  }
}
