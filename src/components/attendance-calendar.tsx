"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/client";
import { formatTime, todayPK } from "@/lib/datetime";
import { ErrorText } from "@/components/ui";
import { AttendanceDialog, type AttendanceDialogTarget } from "@/components/attendance-dialog";

type Person = { id: string; name: string; employeeCode: string; designation: string; status: string };

type DayRecord = {
  id: string;
  date: string;
  checkInAt: string;
  checkOutAt: string | null;
  autoCheckedOut?: boolean;
  manualEntry?: boolean;
  adminName?: string | null;
  adminNote?: string | null;
  project: { id: string; name: string } | null;
};

type MonthData = { month: string; today: string; attendance: DayRecord[] };

function fetchMonth(employeeId: string, month: string) {
  return api<MonthData>(`/api/admin/employees/${employeeId}/attendance?month=${month}`);
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function cx(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(" ");
}

// Moves a "YYYY-MM" month by whole months.
function shiftMonth(month: string, by: number) {
  const [year, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(year, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function monthLabel(month: string) {
  return new Intl.DateTimeFormat("en-PK", { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${month}-01T12:00:00Z`)
  );
}

function longDate(date: string) {
  return new Intl.DateTimeFormat("en-PK", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}T12:00:00Z`));
}

// The month's days laid out Monday-first, with blanks before the 1st.
function monthGrid(month: string) {
  const [year, m] = month.split("-").map(Number);
  const days = new Date(Date.UTC(year, m, 0)).getUTCDate();
  const lead = (new Date(Date.UTC(year, m - 1, 1)).getUTCDay() + 6) % 7;
  const cells: Array<string | null> = Array.from({ length: lead }, () => null);
  for (let day = 1; day <= days; day += 1) cells.push(`${month}-${String(day).padStart(2, "0")}`);
  while (cells.length % 7) cells.push(null);
  return cells;
}

function dayState(record: DayRecord | undefined) {
  if (!record) return "none" as const;
  if (!record.checkOutAt) return "on-duty" as const;
  if (record.autoCheckedOut) return "auto" as const;
  return "done" as const;
}

const STATE_STYLE = {
  none: "border-line bg-paper hover:border-leaf hover:bg-leaf-soft/40",
  done: "border-leaf/30 bg-leaf-soft hover:border-leaf",
  auto: "border-gold/40 bg-gold-soft hover:border-gold",
  "on-duty": "border-gold/60 bg-gold-soft hover:border-gold",
} as const;

export function AttendanceCalendar({
  employee,
  projects,
  onChanged,
}: {
  employee: Person;
  projects: Array<{ id: string; name: string }>;
  onChanged?: () => void;
}) {
  const [month, setMonth] = useState(() => todayPK().slice(0, 7));
  const [data, setData] = useState<MonthData | null>(null);
  // The error belongs to the month it was for, so moving to another month clears it.
  const [failure, setFailure] = useState<{ month: string; message: string } | null>(null);
  const [target, setTarget] = useState<AttendanceDialogTarget | null>(null);
  // The confirmation belongs to the month it was for, so it disappears when the month changes.
  const [notice, setNotice] = useState<{ month: string; text: string } | null>(null);
  const latest = useRef(0);
  // Bumped after a save to fetch the month again.
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    // Only the newest request may fill the grid, so quick month changes never show the wrong month.
    function load() {
      const ticket = ++latest.current;
      fetchMonth(employee.id, month)
        .then((result) => {
          if (ticket !== latest.current) return;
          setData(result);
          setFailure(null);
        })
        .catch((err) => {
          if (ticket !== latest.current) return;
          setFailure({ month, message: err instanceof Error ? err.message : "Could not load attendance" });
        });
    }
    load();
    function refresh() {
      if (document.visibilityState === "visible") load();
    }
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [employee.id, month, reloads]);

  const error = failure?.month === month ? failure.message : null;
  // Loading until this month's answer (or its error) arrives; the grid stays dimmed meanwhile.
  const loading = data?.month !== month && !error;
  const today = data?.today ?? todayPK();
  const thisMonth = today.slice(0, 7);
  const cells = useMemo(() => monthGrid(month), [month]);
  const byDate = useMemo(() => {
    const map = new Map<string, DayRecord>();
    // Only rows of the month on screen: a late response for another month must not paint here.
    if (data?.month === month) for (const row of data.attendance) map.set(row.date, row);
    return map;
  }, [data, month]);

  const active = employee.status === "ACTIVE";
  const records = [...byDate.values()];
  const marked = records.filter((r) => r.manualEntry).length;

  function open(date: string) {
    const record = byDate.get(date);
    setNotice(null);
    if (record) {
      setTarget({ mode: "edit", date, employee, record });
    } else if (active) {
      setTarget({ mode: "mark", date, employee });
    }
  }

  function saved() {
    const date = target ? longDate(target.date) : "";
    setTarget(null);
    setNotice({ month, text: date ? `Attendance updated for ${date}.` : "Attendance updated." });
    setReloads((n) => n + 1);
    onChanged?.();
  }

  return (
    <div className="card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
        <div>
          <h2 className="font-semibold">Attendance calendar</h2>
          <p className="text-sm text-muted">
            {active
              ? "Pick any past day to mark attendance or fix the times."
              : "This employee is inactive. Existing days can be fixed, but new attendance cannot be marked."}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            aria-label="Previous month"
            className="btn btn-ghost btn-icon shrink-0"
            onClick={() => setMonth((m) => shiftMonth(m, -1))}
            type="button"
          >
            <svg aria-hidden="true" className="h-4 w-4" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} viewBox="0 0 24 24">
              <path d="M15 18l-6-6 6-6" />
            </svg>
          </button>
          {/* .input is full width, so the wrapper sets the size. */}
          <div className="w-44 shrink-0">
            <input
              aria-label="Month"
              className="input"
              max={thisMonth}
              onChange={(e) => {
                const value = e.target.value;
                if (/^\d{4}-\d{2}$/.test(value)) setMonth(value > thisMonth ? thisMonth : value);
              }}
              type="month"
              value={month}
            />
          </div>
          <button
            aria-label="Next month"
            className="btn btn-ghost btn-icon shrink-0"
            disabled={month >= thisMonth}
            onClick={() => setMonth((m) => shiftMonth(m, 1))}
            type="button"
          >
            <svg aria-hidden="true" className="h-4 w-4" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} viewBox="0 0 24 24">
              <path d="M9 18l6-6-6-6" />
            </svg>
          </button>
          {month !== thisMonth ? (
            <button className="btn btn-ghost shrink-0 whitespace-nowrap" onClick={() => setMonth(thisMonth)} type="button">
              This month
            </button>
          ) : null}
        </div>
      </div>

      <div className="px-5 py-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="font-semibold">{monthLabel(month)}</p>
          <p className="text-sm text-muted" aria-live="polite">
            {loading
              ? "Loading…"
              : `${records.length} day${records.length === 1 ? "" : "s"} present${
                  marked ? ` · ${marked} marked by admin` : ""
                }`}
          </p>
        </div>

        {notice?.month === month ? (
          <p className="mb-3 rounded-2xl bg-leaf-soft px-4 py-2 text-sm font-semibold text-leaf-dark">{notice.text}</p>
        ) : null}
        <ErrorText message={error} />

        <div className={cx("grid grid-cols-7 gap-1.5 transition-opacity", loading && "opacity-60")}>
          {WEEKDAYS.map((day) => (
            <div key={day} className="pb-1 text-center text-xs font-semibold uppercase tracking-wide text-muted">
              {day}
            </div>
          ))}
          {cells.map((date, index) => {
            if (!date) return <div key={`blank-${index}`} aria-hidden="true" />;
            const record = byDate.get(date);
            const state = dayState(record);
            const future = date > today;
            const clickable = !future && (record || active);
            const day = Number(date.slice(8));
            const label = future
              ? `${longDate(date)}, upcoming`
              : record
                ? `${longDate(date)}, present from ${formatTime(record.checkInAt)}${
                    record.checkOutAt ? ` to ${formatTime(record.checkOutAt)}` : ", still on duty"
                  }. Edit attendance`
                : `${longDate(date)}, no check-in.${active ? " Mark attendance" : ""}`;
            return (
              <button
                aria-label={label}
                className={cx(
                  "relative flex min-h-14 flex-col items-start rounded-xl border p-1.5 text-left transition-colors sm:min-h-20 sm:p-2",
                  future ? "cursor-not-allowed border-transparent bg-canvas/60 text-muted/50" : STATE_STYLE[state],
                  !clickable && !future && "cursor-default hover:border-line hover:bg-paper",
                  date === today && "ring-2 ring-forest/70"
                )}
                disabled={!clickable}
                key={date}
                onClick={() => open(date)}
                title={record?.adminNote ? `Reason: ${record.adminNote}` : undefined}
                type="button"
              >
                <span className={cx("text-sm font-semibold", date === today && "text-forest")}>{day}</span>
                {record ? (
                  <span className="mt-auto hidden w-full text-[11px] leading-tight text-ink sm:block">
                    {formatTime(record.checkInAt)}
                    <br />
                    {record.checkOutAt ? (
                      <>
                        {formatTime(record.checkOutAt)}
                        {record.autoCheckedOut ? <span className="text-muted"> (auto)</span> : null}
                      </>
                    ) : (
                      <span className="font-semibold text-amber-800">On duty</span>
                    )}
                  </span>
                ) : !future && active ? (
                  <span className="mt-auto hidden text-[11px] text-muted sm:block">+ Mark</span>
                ) : null}
                {record ? (
                  <span
                    aria-hidden="true"
                    className={cx(
                      "absolute right-1.5 top-2 h-2 w-2 rounded-full sm:hidden",
                      state === "done" ? "bg-leaf" : "bg-gold"
                    )}
                  />
                ) : null}
                {record?.manualEntry ? (
                  <span className="absolute right-1.5 top-1.5 hidden rounded-full bg-forest px-1.5 text-[10px] font-bold text-white sm:block">
                    Admin
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>

        <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded border border-leaf/30 bg-leaf-soft" /> Checked out
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded border border-gold/40 bg-gold-soft" /> On duty or closed at 8 PM
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded border border-line bg-paper" /> No check-in
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="rounded-full bg-forest px-1.5 text-[10px] font-bold text-white">Admin</span> Marked by admin
          </span>
        </div>
      </div>

      {target ? (
        <AttendanceDialog onClose={() => setTarget(null)} onSaved={saved} projects={projects} target={target} />
      ) : null}
    </div>
  );
}
