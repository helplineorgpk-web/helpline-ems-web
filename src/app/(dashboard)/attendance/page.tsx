"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/client";
import { Dropdown } from "@/components/dropdown";
import { AttendanceDialog, type AttendanceDialogTarget } from "@/components/attendance-dialog";
import { ExportPanel } from "@/components/export-panel";
import { TableSkeleton } from "@/components/skeleton";
import { EmptyState, PageHeader, StatusBadge } from "@/components/ui";
import { durationBetween, formatTime, todayPK } from "@/lib/datetime";
import { telHref } from "@/lib/phone";
import {
  accuracyLabel,
  hasCheckinPosition,
  isManualCheckin,
  mapsUrl,
  missingLocationReason,
  type CheckinLocation,
} from "@/lib/checkin-location";

function CheckinLocationCell({ row }: { row: CheckinLocation }) {
  if (isManualCheckin(row)) {
    return <span className="text-xs text-muted">No location (marked by admin)</span>;
  }
  if (!hasCheckinPosition(row)) {
    return (
      <div>
        <span className="font-semibold text-amber-800">Location not found</span>
        <div className="text-xs text-muted">{missingLocationReason(row)}</div>
      </div>
    );
  }
  return (
    <div>
      <a
        className="font-semibold text-leaf hover:underline"
        href={mapsUrl(row.checkInLat, row.checkInLng)}
        target="_blank"
        rel="noopener noreferrer"
      >
        View on map
      </a>
      <div className="text-xs text-muted">
        {row.checkInLat.toFixed(5)}, {row.checkInLng.toFixed(5)}
        {row.checkInAccuracy != null ? ` · ${accuracyLabel(row.checkInAccuracy)}` : ""}
      </div>
      {row.checkInMocked ? <div className="text-xs font-semibold text-danger">Fake GPS app detected</div> : null}
    </div>
  );
}

type Row = CheckinLocation & {
  id: string;
  checkInAt: string;
  checkOutAt: string | null;
  autoCheckedOut?: boolean | null;
  manualEntry?: boolean | null;
  adminName?: string | null;
  adminEditedAt?: string | null;
  adminNote?: string | null;
  employee: { id: string; name: string; designation: string; employeeCode: string; phone: string | null };
  project: { id: string; name: string } | null;
};

type Payload = {
  date: string;
  records: Row[];
  absent: Array<{ id: string; name: string; designation: string; employeeCode: string; phone: string | null }>;
  summary: { present: number; checkedOut: number; onDuty: number; absent: number };
};

type Project = { id: string; name: string };

export default function AttendancePage() {
  const [date, setDate] = useState(todayPK());
  const [projectId, setProjectId] = useState("");
  const [projects, setProjects] = useState<Project[]>([]);
  const [data, setData] = useState<Payload | null>(null);
  const [dialog, setDialog] = useState<AttendanceDialogTarget | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const today = todayPK();
  // Attendance can be marked for today and past days, never ahead.
  const canMark = date <= today;

  useEffect(() => {
    api<{ projects: Project[] }>("/api/admin/projects").then((d) => setProjects(d.projects));
  }, []);

  const load = useCallback(() => {
    const params = new URLSearchParams({ date });
    if (projectId) params.set("projectId", projectId);
    return api<Payload>(`/api/admin/attendance?${params}`).then(setData);
  }, [date, projectId]);

  useEffect(() => {
    load();
  }, [load]);

  function saved() {
    const name = dialog?.employee.name;
    setNotice(name ? `Attendance saved for ${name}.` : "Attendance saved.");
    setDialog(null);
    load();
  }

  return (
    <div>
      <PageHeader
        eyebrow="Time"
        title="Attendance"
        description="Check-in when the employee opens the app, check-out when they submit the daily report. If the app is not working, mark attendance here. Times are Pakistan time."
      />

      {notice ? (
        <div className="mb-6 flex items-center justify-between gap-3 rounded-2xl bg-leaf-soft px-4 py-3 text-sm font-medium text-leaf-dark">
          <span>{notice}</span>
          <button className="text-xs font-bold hover:underline" onClick={() => setNotice(null)} type="button">
            Dismiss
          </button>
        </div>
      ) : null}

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <input
          className="input"
          type="date"
          value={date}
          max={today}
          onChange={(e) => {
            setDate(e.target.value || today);
            setNotice(null);
          }}
        />
        <Dropdown
          className="sm:col-span-2"
          value={projectId}
          onChange={setProjectId}
          options={[{ value: "", label: "All projects" }, ...projects.map((p) => ({ value: p.id, label: p.name }))]}
        />
      </div>

      <ExportPanel kinds={["attendance", "reports"]} filters={{ projectId }} />

      {data ? (
        <>
          <div className="mb-6 grid gap-4 sm:grid-cols-4">
            {[
              ["Present", data.summary.present],
              ["On duty", data.summary.onDuty],
              ["Checked out", data.summary.checkedOut],
              ["Absent", data.summary.absent],
            ].map(([label, value]) => (
              <div key={label} className="card card-hover px-5 py-5">
                <p className="text-xs font-bold uppercase tracking-wider text-muted">{label}</p>
                <p className="mt-1 text-2xl font-semibold">{value}</p>
              </div>
            ))}
          </div>

          <div className="card mb-6">
            <h2 className="border-b border-line px-5 py-4 font-semibold">Checked in</h2>
            {data.records.length === 0 ? (
              <EmptyState title="No check-ins for this date" />
            ) : (
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Employee</th>
                      <th>Project</th>
                      <th>Check-in</th>
                      <th>Check-in location</th>
                      <th>Check-out</th>
                      <th>Hours</th>
                      <th>Status</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {data.records.map((row) => (
                      <tr key={row.id}>
                        <td>
                          <Link className="font-semibold hover:text-leaf" href={`/employees/${row.employee.id}`}>
                            {row.employee.name}
                          </Link>
                          <div className="text-xs text-muted">
                            {row.employee.employeeCode} · {row.employee.designation}
                            {row.employee.phone ? (
                              <>
                                {" · "}
                                <a className="hover:text-leaf" href={telHref(row.employee.phone)} onClick={(e) => e.stopPropagation()}>
                                  {row.employee.phone}
                                </a>
                              </>
                            ) : null}
                          </div>
                        </td>
                        <td>{row.project?.name || "—"}</td>
                        <td>{formatTime(row.checkInAt)}</td>
                        <td>
                          <CheckinLocationCell row={row} />
                        </td>
                        <td>{row.checkOutAt ? formatTime(row.checkOutAt) : "—"}</td>
                        <td>{row.checkOutAt ? durationBetween(row.checkInAt, row.checkOutAt) : "—"}</td>
                        <td>
                          <StatusBadge status={row.checkOutAt ? (row.autoCheckedOut ? "AUTO_CHECKED_OUT" : "CHECKED_OUT") : "ON_DUTY"} />
                          {row.adminName ? (
                            <div className="mt-1 max-w-[16rem] text-xs text-muted">
                              {row.manualEntry ? "Marked" : "Edited"} by {row.adminName}
                              {row.adminNote ? <span className="block italic">“{row.adminNote}”</span> : null}
                            </div>
                          ) : null}
                        </td>
                        <td className="text-right">
                          <button
                            className="btn btn-ghost whitespace-nowrap px-3 py-1 text-xs"
                            onClick={() => {
                              setNotice(null);
                              setDialog({ mode: "edit", date: data.date, employee: row.employee, record: row });
                            }}
                            type="button"
                          >
                            {row.checkOutAt ? "Edit" : "Check out"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="card">
            <h2 className="border-b border-line px-5 py-4 font-semibold">Not checked in</h2>
            {data.absent.length === 0 ? (
              <EmptyState title="Everyone active has checked in" />
            ) : (
              <div className="divide-y divide-line">
                {data.absent.map((emp) => (
                  <div key={emp.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 hover:bg-canvas">
                    <div>
                      <Link className="font-semibold hover:text-leaf" href={`/employees/${emp.id}`}>
                        {emp.name}
                      </Link>
                      <p className="text-xs text-muted">
                        {emp.employeeCode} · {emp.designation}
                        {emp.phone ? ` · ${emp.phone}` : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <StatusBadge status="ABSENT" />
                      {canMark ? (
                        <button
                          className="btn btn-primary px-3 py-1 text-xs"
                          onClick={() => {
                            setNotice(null);
                            setDialog({ mode: "mark", date: data.date, employee: emp });
                          }}
                          type="button"
                        >
                          Mark present
                        </button>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      ) : (
        <TableSkeleton rows={5} />
      )}

      {dialog ? (
        <AttendanceDialog
          key={`${dialog.mode}-${dialog.employee.id}-${dialog.date}`}
          target={dialog}
          projects={projects}
          onClose={() => setDialog(null)}
          onSaved={saved}
        />
      ) : null}
    </div>
  );
}
