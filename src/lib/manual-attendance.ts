import { z } from "zod";
import { AUTO_CHECKOUT_LABEL, autoCheckoutAt } from "./attendance";
import { isCalendarDate, todayPK } from "./datetime";
import { isObjectId } from "./object-id";

// Attendance an admin marks or corrects from the dashboard, for days the staff app could not be used.
// The app's rules still apply: the day is a Pakistan date, and duty ends at 8 PM.

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export const manualTimesSchema = z.object({
  checkIn: z.string().regex(TIME, "Enter a check-in time"),
  // Empty or missing: still on duty. A past day left open closes at 8 PM like any other.
  checkOut: z
    .string()
    .nullish()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || TIME.test(v), "Enter a valid check-out time"),
  projectId: z
    .string()
    .nullish()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || isObjectId(v), "Invalid project"),
  // Left out: keep the saved reason. Empty: clear it.
  note: z
    .string()
    .max(300, "Keep the note under 300 characters")
    .nullish()
    .transform((v) => (v === undefined ? undefined : v?.trim() || null)),
});

export const markAttendanceSchema = manualTimesSchema.extend({
  employeeId: z.string().refine(isObjectId, "Select an employee"),
  date: z.string().refine(isCalendarDate, "Select a valid date"),
});

// "HH:MM" on a Pakistan date. Pakistan is UTC+5 all year.
export function timeOnDatePK(date: string, time: string) {
  return new Date(`${date}T${time}:00+05:00`);
}

export function firstIssue(error: z.ZodError) {
  return error.issues[0]?.message || "Check the form and try again";
}

/** Turns the form's times into check-in/out moments, or says why they cannot be saved. */
export function resolveManualTimes(
  date: string,
  checkIn: string,
  checkOut: string | null,
  now = new Date(),
): { error: string } | { checkInAt: Date; checkOutAt: Date | null } {
  const today = todayPK(now);
  if (date > today) return { error: "Attendance cannot be marked for a future date" };

  const dutyEnds = autoCheckoutAt(date);
  const checkInAt = timeOnDatePK(date, checkIn);
  if (checkInAt >= dutyEnds) return { error: `Check-in must be before ${AUTO_CHECKOUT_LABEL}` };
  if (date === today && checkInAt > now) return { error: "Check-in time has not come yet" };

  if (!checkOut) return { checkInAt, checkOutAt: null };
  const checkOutAt = timeOnDatePK(date, checkOut);
  if (checkOutAt <= checkInAt) return { error: "Check-out must be after check-in" };
  if (checkOutAt > dutyEnds) return { error: `Check-out cannot be after ${AUTO_CHECKOUT_LABEL}` };
  if (date === today && checkOutAt > now) return { error: "Check-out time has not come yet" };
  return { checkInAt, checkOutAt };
}

export const ATTENDANCE_INCLUDE = {
  employee: {
    select: { id: true, name: true, designation: true, employeeCode: true, phone: true, status: true },
  },
  project: { select: { id: true, name: true, type: true, code: true } },
} as const;
