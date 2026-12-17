import { jsonError, jsonOk } from "@/lib/http";
import { isObjectId } from "@/lib/object-id";
import { todayPK } from "@/lib/datetime";
import { closeOverdueAttendance } from "@/lib/attendance";
import { getEmployeeAttendanceMonth } from "@/lib/employees";

type Params = { params: Promise<{ id: string }> };

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

// One month of an employee's attendance for the calendar on their page. ?month=YYYY-MM, default this month.
export async function GET(request: Request, { params }: Params) {
  const { id } = await params;
  if (!isObjectId(id)) return jsonError("Employee not found", 404);
  const month = new URL(request.url).searchParams.get("month") || todayPK().slice(0, 7);
  if (!MONTH.test(month)) return jsonError("Choose a month as YYYY-MM");

  try {
    // A day nobody checked out of shows as closed at 8 PM, the same as everywhere else.
    await closeOverdueAttendance(id).catch((error) =>
      console.error("Auto check-out before attendance calendar failed", error instanceof Error ? error.message : error)
    );
    const result = await getEmployeeAttendanceMonth(id, month);
    if (!result) return jsonError("Employee not found", 404);
    return jsonOk({ month, today: todayPK(), ...result });
  } catch (error) {
    console.error("GET /api/admin/employees/[id]/attendance failed", error instanceof Error ? error.message : error);
    return jsonError("Could not load attendance", 500);
  }
}
