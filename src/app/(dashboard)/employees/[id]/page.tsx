"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/client";
import { Dropdown } from "@/components/dropdown";
import { DetailSkeleton } from "@/components/skeleton";
import { AttendanceCalendar } from "@/components/attendance-calendar";
import { ErrorText, Field, PageHeader, Pagination, StatusBadge, TypeBadge } from "@/components/ui";
import { formatDate, formatTime } from "@/lib/datetime";
import { EMPLOYEE_STATUSES, APP_ROLES } from "@/lib/constants";
import { EyeIcon, EyeOffIcon, IconButton, TrashIcon } from "@/components/icon-button";
import {
  accuracyLabel,
  hasCheckinPosition,
  isManualCheckin,
  mapsUrl,
  missingLocationReason,
  type CheckinLocation,
} from "@/lib/checkin-location";

type Project = { id: string; name: string; type: string; status: string };
type Paging = { page: number; pages: number; total: number; pageSize: number };
type HistoryPages = { attendance: number; reports: number };
type Employee = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  designation: string;
  role: string;
  employeeCode: string;
  status: string;
  assignments: Array<{ id: string; project: Project }>;
  attendance: Array<CheckinLocation & {
    id: string;
    date: string;
    checkInAt: string;
    checkOutAt: string | null;
    autoCheckedOut?: boolean;
    manualEntry?: boolean;
    adminName?: string | null;
    adminNote?: string | null;
    project: { name: string } | null;
  }>;
  reports: Array<{ id: string; date: string; summary: string; submittedLate?: boolean; project: { name: string; type: string } }>;
  attendancePaging: Paging;
  reportsPaging: Paging;
};

type EmployeeDetail = { employee: Employee; projects: Project[] };

function fetchEmployee(id: string, pages: HistoryPages) {
  return api<{ employee: Employee }>(
    `/api/admin/employees/${id}?attendancePage=${pages.attendance}&reportsPage=${pages.reports}`
  ).then((data) => data.employee);
}

async function fetchEmployeeDetail(id: string, pages: HistoryPages): Promise<EmployeeDetail> {
  const [employee, p] = await Promise.all([
    fetchEmployee(id, pages),
    api<{ projects: Project[] }>("/api/admin/projects"),
  ]);
  return { employee, projects: p.projects.filter((x) => x.status === "ACTIVE") };
}

export default function EmployeeDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [selected, setSelected] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [canDeleteAccounts, setCanDeleteAccounts] = useState(false);
  const [historyBusy, setHistoryBusy] = useState(false);
  // A ref so the focus refresh keeps whichever history pages are open.
  const historyPages = useRef<HistoryPages>({ attendance: 1, reports: 1 });

  function apply(data: EmployeeDetail) {
    setEmployee(data.employee);
    setProjects(data.projects);
  }

  async function load() {
    apply(await fetchEmployeeDetail(id, historyPages.current));
  }

  async function showHistoryPage(list: keyof HistoryPages, page: number) {
    historyPages.current = { ...historyPages.current, [list]: page };
    setHistoryBusy(true);
    try {
      const fresh = await fetchEmployee(id, historyPages.current);
      // Swap only the history lists so unsaved edits in the form survive paging.
      setEmployee((current) =>
        current
          ? {
              ...current,
              attendance: fresh.attendance,
              attendancePaging: fresh.attendancePaging,
              reports: fresh.reports,
              reportsPaging: fresh.reportsPaging,
            }
          : fresh
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load history");
    } finally {
      setHistoryBusy(false);
    }
  }

  useEffect(() => {
    historyPages.current = { attendance: 1, reports: 1 };
    api<{ admin: { canDeleteAccounts: boolean } }>("/api/admin/me")
      .then((data) => setCanDeleteAccounts(data.admin.canDeleteAccounts))
      .catch(() => setCanDeleteAccounts(false));
    fetchEmployeeDetail(id, historyPages.current)
      .then(apply)
      .catch((err) => setError(err.message));
    function refresh() {
      if (document.visibilityState === "visible") {
        fetchEmployeeDetail(id, historyPages.current).then(apply).catch(() => null);
      }
    }
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [id]);

  const assignedIds = useMemo(
    () => new Set(employee?.assignments.map((a) => a.project.id) || []),
    [employee]
  );
  const available = projects.filter((p) => !assignedIds.has(p.id));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!employee) return;
    setSaving(true);
    setError(null);
    try {
      await api(`/api/admin/employees/${id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: employee.name,
          email: employee.email,
          phone: employee.phone,
          designation: employee.designation,
          role: employee.role,
          status: employee.status,
          ...(password ? { password } : {}),
        }),
      });
      setPassword("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function assign() {
    if (!selected) return;
    setError(null);
    try {
      await api(`/api/admin/employees/${id}/assign`, {
        method: "POST",
        body: JSON.stringify({ projectIds: [selected] }),
      });
      setSelected("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not assign project");
    }
  }

  async function unassign(projectId: string) {
    setError(null);
    try {
      await api(`/api/admin/employees/${id}/assign`, {
        method: "DELETE",
        body: JSON.stringify({ projectId }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove project");
    }
  }

  async function remove() {
    if (!canDeleteAccounts) return;
    if (!confirm("Delete this employee? Their assignments, attendance, and daily reports will be removed.")) return;
    try {
      await api(`/api/admin/employees/${id}`, { method: "DELETE" });
      router.push("/employees");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete employee");
    }
  }

  if (!employee) return <DetailSkeleton />;

  return (
    <div>
      <PageHeader
        eyebrow={employee.employeeCode}
        title={employee.name}
        description="App login, role, project assignment, attendance and daily reports for this person."
        actions={
          canDeleteAccounts ? (
            <IconButton label="Delete" onClick={remove} tone="danger">
              <TrashIcon />
            </IconButton>
          ) : null
        }
      />

      <div className="grid gap-6 xl:grid-cols-5">
        <form className="card space-y-4 p-6 xl:col-span-3" onSubmit={save}>
          <ErrorText message={error} />
          <Field label="Full name">
            <input className="input" value={employee.name} onChange={(e) => setEmployee({ ...employee, name: e.target.value })} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Email">
              <input className="input" value={employee.email} onChange={(e) => setEmployee({ ...employee, email: e.target.value })} />
            </Field>
            <Field label="Contact number">
              <input
                className="input"
                required
                type="tel"
                inputMode="tel"
                placeholder="0300 1234567"
                value={employee.phone || ""}
                onChange={(e) => setEmployee({ ...employee, phone: e.target.value })}
              />
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Designation">
              <input className="input" value={employee.designation} onChange={(e) => setEmployee({ ...employee, designation: e.target.value })} />
            </Field>
            <Field label="App role">
              <Dropdown
                value={employee.role || "STAFF"}
                onChange={(role) => setEmployee({ ...employee, role })}
                options={APP_ROLES.map((item) => ({ value: item.value, label: item.label }))}
              />
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Status">
              <Dropdown
                value={employee.status}
                onChange={(status) => setEmployee({ ...employee, status })}
                options={EMPLOYEE_STATUSES.map((item) => ({ value: item.value, label: item.label }))}
              />
            </Field>
          </div>
          <Field label="Reset app password (optional)">
            <div className="relative">
              <input
                className="input pr-11"
                placeholder="Leave blank to keep current"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <button
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-muted hover:bg-canvas hover:text-ink"
                onClick={() => setShowPassword((v) => !v)}
                type="button"
              >
                {showPassword ? <EyeOffIcon /> : <EyeIcon />}
              </button>
            </div>
          </Field>
          <button className="btn btn-primary" disabled={saving} type="submit">
            {saving ? "Saving…" : "Save employee"}
          </button>
        </form>

        <div className="card p-5 xl:col-span-2">
          <h2 className="font-semibold">Assigned projects</h2>
          <div className="mt-4 mb-4 flex gap-2">
            <Dropdown
              value={selected}
              onChange={setSelected}
              placeholder="Select project"
              onOpen={load}
              options={[{ value: "", label: "Select project" }, ...available.map((p) => ({ value: p.id, label: p.name }))]}
            />
            <button className="btn btn-dark shrink-0" onClick={assign} type="button">
              Assign
            </button>
          </div>
          <div className="space-y-2">
            {employee.assignments.map((a) => (
              <div key={a.id} className="flex items-center justify-between rounded-2xl border border-line px-3 py-2.5">
                <div>
                  <Link className="font-semibold hover:text-leaf" href={`/projects/${a.project.id}`}>
                    {a.project.name}
                  </Link>
                  <div className="mt-1">
                    <TypeBadge type={a.project.type} />
                  </div>
                </div>
                <button className="btn btn-ghost px-3 py-1 text-xs" onClick={() => unassign(a.project.id)} type="button">
                  Remove
                </button>
              </div>
            ))}
            {employee.assignments.length === 0 ? <p className="text-sm text-muted">Not assigned to any project.</p> : null}
          </div>
        </div>
      </div>

      <div className="mt-6">
        <AttendanceCalendar
          employee={employee}
          projects={projects}
          // Refresh only the history lists so unsaved edits in the form above survive.
          onChanged={() => showHistoryPage("attendance", historyPages.current.attendance)}
        />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <div className="card">
          <h2 className="border-b border-line px-5 py-4 font-semibold">Recent attendance</h2>
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>In</th>
                  <th>Location</th>
                  <th>Out</th>
                </tr>
              </thead>
              <tbody>
                {employee.attendance.map((row) => (
                  <tr key={row.id}>
                    <td>{formatDate(row.date)}</td>
                    <td>
                      {formatTime(row.checkInAt)}
                      {row.adminName ? (
                        <div className="text-xs text-muted" title={row.adminNote ? `Reason: ${row.adminNote}` : undefined}>
                          {row.manualEntry ? "Marked" : "Edited"} by {row.adminName}
                        </div>
                      ) : null}
                    </td>
                    <td>
                      {isManualCheckin(row) ? (
                        <span className="text-xs text-muted">By admin</span>
                      ) : hasCheckinPosition(row) ? (
                        <>
                          <a
                            className="font-semibold text-leaf hover:underline"
                            href={mapsUrl(row.checkInLat, row.checkInLng)}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            Map
                          </a>
                          {row.checkInAccuracy != null ? (
                            <span className="ml-1 text-xs text-muted">{accuracyLabel(row.checkInAccuracy)}</span>
                          ) : null}
                          {row.checkInMocked ? <div className="text-xs font-semibold text-danger">Fake GPS</div> : null}
                        </>
                      ) : (
                        <span className="text-xs text-amber-800" title={missingLocationReason(row)}>
                          Location not found
                        </span>
                      )}
                    </td>
                    <td>
                      {row.checkOutAt ? (
                        <>
                          {formatTime(row.checkOutAt)}
                          {row.autoCheckedOut ? <span className="ml-1 text-xs text-muted">(auto)</span> : null}
                        </>
                      ) : (
                        <StatusBadge status="ON_DUTY" />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {employee.attendance.length === 0 ? <p className="px-5 py-6 text-sm text-muted">No attendance yet.</p> : null}
          <Pagination
            {...employee.attendancePaging}
            busy={historyBusy}
            onChange={(page) => showHistoryPage("attendance", page)}
          />
        </div>
        <div className="card">
          <h2 className="border-b border-line px-5 py-4 font-semibold">Recent reports</h2>
          <div className="divide-y divide-line">
            {employee.reports.map((report) => (
              <Link key={report.id} href={`/reports/${report.id}`} className="block px-5 py-3 hover:bg-canvas">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-semibold">{formatDate(report.date)}</p>
                  <div className="flex items-center gap-1.5">
                    {report.submittedLate ? <StatusBadge status="LATE" /> : null}
                    <TypeBadge type={report.project.type} />
                  </div>
                </div>
                <p className="text-sm text-muted">{report.summary}</p>
              </Link>
            ))}
            {employee.reports.length === 0 ? <p className="px-5 py-6 text-sm text-muted">No reports yet.</p> : null}
          </div>
          <Pagination
            {...employee.reportsPaging}
            busy={historyBusy}
            onChange={(page) => showHistoryPage("reports", page)}
          />
        </div>
      </div>
    </div>
  );
}
