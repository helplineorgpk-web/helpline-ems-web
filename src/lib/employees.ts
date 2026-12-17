import {
  asDate,
  countDocuments,
  insertDocument,
  objectId,
  optionalNumber,
  optionalText,
  readCollection,
  text,
  updateDocument,
} from "./documents";
import { prisma } from "./prisma";

export async function nextEmployeeCode() {
  const last = await prisma.employee.findFirst({
    orderBy: { employeeCode: "desc" },
    select: { employeeCode: true },
  });
  const n = last ? Number(last.employeeCode.replace(/\D/g, "")) + 1 : 1;
  return `EMP-${String(Number.isFinite(n) ? n : 1).padStart(4, "0")}`;
}

export function serializeEmployee<
  T extends {
    passwordHash?: string;
    role?: string | null;
    assignments?: { project: unknown; assignedAt: Date }[];
    reports?: { project: unknown }[];
  },
>(employee: T) {
  const { passwordHash: _passwordHash, assignments, reports, ...rest } = employee;
  void _passwordHash;
  return {
    ...rest,
    ...(assignments ? { assignments: assignments.filter((row) => row.project) } : {}),
    ...(reports ? { reports: reports.filter((row) => row.project) } : {}),
    role: rest.role === "SUPERVISOR" ? "SUPERVISOR" : "STAFF",
  };
}

function present<T>(value: T | null | undefined): value is T {
  return value != null;
}

type ProjectRow = {
  id: string;
  name: string;
  code: string;
  type: string;
  location: string | null;
  description: string | null;
  status: string;
  createdAt: Date;
  updatedAt: Date;
};

function mapProject(doc: Record<string, unknown>): ProjectRow | null {
  const id = objectId(doc._id);
  if (!id) return null;
  return {
    id,
    name: text(doc.name, "Untitled project"),
    code: text(doc.code),
    type: text(doc.type, "other"),
    location: optionalText(doc.location),
    description: optionalText(doc.description),
    status: text(doc.status, "ACTIVE"),
    createdAt: asDate(doc.createdAt),
    updatedAt: asDate(doc.updatedAt ?? doc.createdAt),
  };
}

function mapEmployee(doc: Record<string, unknown>) {
  const id = objectId(doc._id);
  if (!id) return null;
  return {
    id,
    employeeCode: text(doc.employeeCode, "EMP-0000"),
    name: text(doc.name, "Unnamed"),
    email: text(doc.email),
    phone: optionalText(doc.phone),
    designation: text(doc.designation),
    role: text(doc.role, "STAFF"),
    status: text(doc.status, "ACTIVE"),
    createdAt: asDate(doc.createdAt),
    updatedAt: asDate(doc.updatedAt ?? doc.createdAt),
  };
}

function projectsById(docs: Record<string, unknown>[]) {
  return new Map(
    docs
      .map(mapProject)
      .filter((project): project is ProjectRow => Boolean(project))
      .map((project) => [project.id, project]),
  );
}

function mapAssignment(doc: Record<string, unknown>, projects: Map<string, ProjectRow>) {
  const id = objectId(doc._id);
  const employeeId = objectId(doc.employeeId);
  const projectId = objectId(doc.projectId);
  if (!id || !employeeId) return null;
  return {
    id,
    employeeId,
    projectId,
    assignedAt: asDate(doc.assignedAt),
    project: projectId ? projects.get(projectId) ?? null : null,
  };
}

export async function listEmployees(filters: {
  q?: string | null;
  status?: string | null;
  role?: string | null;
  projectId?: string | null;
}) {
  const [employeeDocs, assignmentDocs, projectDocs] = await Promise.all([
    readCollection("Employee"),
    readCollection("ProjectAssignment"),
    readCollection("Project"),
  ]);
  const projects = projectsById(projectDocs);
  const assignments = new Map<string, NonNullable<ReturnType<typeof mapAssignment>>[]>();
  for (const doc of assignmentDocs) {
    const row = mapAssignment(doc, projects);
    if (!row) continue;
    const rows = assignments.get(row.employeeId) ?? [];
    rows.push(row);
    assignments.set(row.employeeId, rows);
  }

  const q = filters.q?.trim().toLowerCase() ?? "";
  return employeeDocs
    .map(mapEmployee)
    .filter(present)
    .map((employee) => ({
      ...employee,
      assignments: (assignments.get(employee.id) ?? []).sort((a, b) => b.assignedAt.getTime() - a.assignedAt.getTime()),
    }))
    .filter((employee) => {
      if (filters.status && employee.status !== filters.status) return false;
      if (filters.role && employee.role !== filters.role) return false;
      if (filters.projectId && !employee.assignments.some((row) => row.projectId === filters.projectId)) return false;
      if (!q) return true;
      return [employee.name, employee.email, employee.employeeCode, employee.phone, employee.designation].some((value) =>
        String(value ?? "").toLowerCase().includes(q),
      );
    })
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .map((employee) => serializeEmployee(employee));
}

export const DETAIL_PAGE_SIZE = 10;

function pageInfo(requested: number | undefined, total: number) {
  const pages = Math.max(1, Math.ceil(total / DETAIL_PAGE_SIZE));
  const page = Math.min(Math.max(1, Math.floor(requested || 1)), pages);
  return { page, pages, total, pageSize: DETAIL_PAGE_SIZE };
}

function mapAttendance(doc: Record<string, unknown>, projects: Map<string, ProjectRow>) {
  const rowId = objectId(doc._id);
  if (!rowId) return null;
  const projectId = objectId(doc.projectId);
  return {
    id: rowId,
    employeeId: objectId(doc.employeeId),
    projectId: projectId || null,
    date: text(doc.date),
    checkInAt: asDate(doc.checkInAt),
    checkOutAt: doc.checkOutAt == null ? null : asDate(doc.checkOutAt),
    autoCheckedOut: doc.autoCheckedOut === true,
    checkInLat: optionalNumber(doc.checkInLat),
    checkInLng: optionalNumber(doc.checkInLng),
    checkInAccuracy: optionalNumber(doc.checkInAccuracy),
    checkInMocked: doc.checkInMocked === true,
    checkInLocationStatus: optionalText(doc.checkInLocationStatus),
    manualEntry: doc.manualEntry === true,
    adminName: optionalText(doc.adminName),
    adminNote: optionalText(doc.adminNote),
    createdAt: asDate(doc.createdAt),
    project: projectId ? projects.get(projectId) ?? null : null,
  };
}

export async function getEmployeeDetail(
  id: string,
  options: { attendancePage?: number; reportsPage?: number } = {},
) {
  if (!/^[a-f0-9]{24}$/i.test(id)) return null;
  const oid = { $oid: id };
  const [attendanceTotal, reportsTotal] = await Promise.all([
    countDocuments("Attendance", { employeeId: oid }),
    countDocuments("DailyReport", { employeeId: oid }),
  ]);
  const attendancePaging = pageInfo(options.attendancePage, attendanceTotal);
  const reportsPaging = pageInfo(options.reportsPage, reportsTotal);
  // _id breaks ties between rows on the same date so pages never overlap.
  const newestFirst = { date: -1, _id: -1 };
  const [employeeDocs, assignmentDocs, projectDocs, attendanceDocs, reportDocs] = await Promise.all([
    readCollection("Employee", { _id: oid }, undefined, 1),
    readCollection("ProjectAssignment", { employeeId: oid }),
    readCollection("Project"),
    readCollection(
      "Attendance",
      { employeeId: oid },
      newestFirst,
      DETAIL_PAGE_SIZE,
      (attendancePaging.page - 1) * DETAIL_PAGE_SIZE,
    ),
    readCollection(
      "DailyReport",
      { employeeId: oid },
      newestFirst,
      DETAIL_PAGE_SIZE,
      (reportsPaging.page - 1) * DETAIL_PAGE_SIZE,
    ),
  ]);
  const employee = employeeDocs.map(mapEmployee).find(Boolean);
  if (!employee) return null;
  const projects = projectsById(projectDocs);

  const attendance = attendanceDocs
    .map((doc) => mapAttendance(doc, projects))
    .filter(present)
    .sort((a, b) => b.date.localeCompare(a.date));

  const reports = reportDocs
    .map((doc) => {
      const rowId = objectId(doc._id);
      if (!rowId) return null;
      const projectId = objectId(doc.projectId);
      return {
        id: rowId,
        employeeId: objectId(doc.employeeId),
        projectId,
        date: text(doc.date),
        summary: text(doc.summary),
        details: text(doc.details),
        submittedLate: doc.submittedLate === true,
        createdAt: asDate(doc.createdAt),
        updatedAt: asDate(doc.updatedAt ?? doc.createdAt),
        project: projectId ? projects.get(projectId) ?? null : null,
      };
    })
    .filter(present)
    .sort((a, b) => b.date.localeCompare(a.date));

  return serializeEmployee({
    ...employee,
    assignments: assignmentDocs
      .map((doc) => mapAssignment(doc, projects))
      .filter(present)
      .sort((a, b) => b.assignedAt.getTime() - a.assignedAt.getTime()),
    attendance,
    attendancePaging,
    reports,
    reportsPaging,
  });
}

// One calendar month ("YYYY-MM") of an employee's attendance, oldest first. Null when the employee is missing.
export async function getEmployeeAttendanceMonth(id: string, month: string) {
  if (!/^[a-f0-9]{24}$/i.test(id)) return null;
  const oid = { $oid: id };
  const [employeeDocs, attendanceDocs, projectDocs] = await Promise.all([
    readCollection("Employee", { _id: oid }, undefined, 1),
    // Dates are "YYYY-MM-DD" strings, so a string range covers the month.
    readCollection("Attendance", { employeeId: oid, date: { $gte: `${month}-01`, $lte: `${month}-31` } }, { date: 1, _id: 1 }),
    readCollection("Project"),
  ]);
  const employee = employeeDocs.map(mapEmployee).find(Boolean);
  if (!employee) return null;
  const projects = projectsById(projectDocs);
  return {
    employee: { id: employee.id, status: employee.status, createdAt: employee.createdAt },
    attendance: attendanceDocs.map((doc) => mapAttendance(doc, projects)).filter(present),
  };
}

async function emailTaken(email: string, exceptId: string) {
  const docs = await readCollection("Employee");
  return docs.some((doc) => objectId(doc._id) !== exceptId && text(doc.email).toLowerCase() === email);
}

export async function updateEmployee(
  id: string,
  data: {
    name?: string;
    email?: string;
    phone?: string | null;
    designation?: string;
    role?: string;
    status?: string;
    passwordHash?: string;
  },
) {
  const existing = await readCollection("Employee", { _id: { $oid: id } }, undefined, 1);
  if (!existing.length) return null;
  if (data.email && (await emailTaken(data.email, id))) return { error: "email" as const };

  const set: Record<string, unknown> = { updatedAt: { $date: new Date().toISOString() } };
  if (data.name !== undefined) set.name = data.name;
  if (data.email !== undefined) set.email = data.email;
  if (data.phone !== undefined) set.phone = data.phone;
  if (data.designation !== undefined) set.designation = data.designation;
  if (data.role !== undefined) set.role = data.role;
  if (data.status !== undefined) set.status = data.status;
  if (data.passwordHash !== undefined) set.passwordHash = data.passwordHash;
  await updateDocument("Employee", id, set);
  return { employee: await getEmployeeDetail(id) };
}

export async function assignEmployeeProjects(employeeId: string, projectIds: string[]) {
  const employee = await readCollection("Employee", { _id: { $oid: employeeId } }, undefined, 1);
  if (!employee.length) return { error: "employee" as const };

  const unique = [...new Set(projectIds)];
  const projects = await readCollection("Project", { _id: { $in: unique.map((id) => ({ $oid: id })) } });
  if (projects.length !== unique.length) return { error: "project" as const };

  const existing = await readCollection("ProjectAssignment", { employeeId: { $oid: employeeId } });
  const assigned = new Set(existing.map((doc) => objectId(doc.projectId)));
  const now = { $date: new Date().toISOString() };
  for (const projectId of unique) {
    if (assigned.has(projectId)) continue;
    await insertDocument("ProjectAssignment", {
      employeeId: { $oid: employeeId },
      projectId: { $oid: projectId },
      assignedAt: now,
    });
  }

  const detail = await getEmployeeDetail(employeeId);
  return { assignments: detail && "assignments" in detail ? detail.assignments ?? [] : [] };
}
