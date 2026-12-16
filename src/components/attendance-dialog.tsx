"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "@/lib/client";
import { formatDate, timeInputPK, todayPK } from "@/lib/datetime";
import { ErrorText, Field } from "@/components/ui";

type Person = { id: string; name: string; employeeCode: string; designation: string };

export type AttendanceDialogTarget =
  // Mark attendance for someone with no record on this date.
  | { mode: "mark"; date: string; employee: Person }
  // Correct an existing record (set a check-out, fix times).
  | {
      mode: "edit";
      date: string;
      employee: Person;
      record: {
        id: string;
        checkInAt: string;
        checkOutAt: string | null;
        autoCheckedOut?: boolean | null;
        manualEntry?: boolean | null;
        adminNote?: string | null;
        project: { id: string; name: string } | null;
      };
    };

const DEFAULT_CHECK_IN = "09:00";

function defaultCheckIn(date: string) {
  // Today, before 9 AM: the current time, since a future check-in is refused.
  if (date !== todayPK()) return DEFAULT_CHECK_IN;
  const now = timeInputPK(new Date());
  return now < DEFAULT_CHECK_IN ? now : DEFAULT_CHECK_IN;
}

export function AttendanceDialog({
  target,
  projects,
  onClose,
  onSaved,
}: {
  target: AttendanceDialogTarget;
  projects: Array<{ id: string; name: string }>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const editing = target.mode === "edit" ? target.record : null;
  const [checkIn, setCheckIn] = useState(editing ? timeInputPK(editing.checkInAt) : defaultCheckIn(target.date));
  const [checkOut, setCheckOut] = useState(() => {
    if (!editing) return "";
    // An 8 PM automatic check-out is shown empty so the admin enters the real time.
    if (editing.checkOutAt) return editing.autoCheckedOut ? "" : timeInputPK(editing.checkOutAt);
    // Checking out someone still on duty today: start from now.
    return target.date === todayPK() ? timeInputPK(new Date()) : "";
  });
  const [projectId, setProjectId] = useState(editing?.project?.id ?? "");
  const [note, setNote] = useState(editing?.adminNote ?? "");
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !busy) onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const isToday = target.date === todayPK();

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const payload = { checkIn, checkOut: checkOut || null, projectId: projectId || null, note: note || null };
    try {
      if (editing) {
        await api(`/api/admin/attendance/${editing.id}`, { method: "PATCH", body: JSON.stringify(payload) });
      } else {
        await api("/api/admin/attendance", {
          method: "POST",
          body: JSON.stringify({ ...payload, employeeId: target.employee.id, date: target.date }),
        });
      }
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save attendance");
      setBusy(false);
    }
  }

  async function remove() {
    if (!editing) return;
    // First click asks; the second removes.
    if (!confirmRemove) {
      setConfirmRemove(true);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api(`/api/admin/attendance/${editing.id}`, { method: "DELETE" });
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove attendance");
      setBusy(false);
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-end justify-center bg-forest-deep/50 p-4 sm:items-center"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <form
        aria-labelledby="attendance-dialog-title"
        aria-modal="true"
        className="card max-h-[90vh] w-full max-w-lg overflow-auto p-6"
        onSubmit={save}
        role="dialog"
      >
        <h2 className="text-xl font-semibold" id="attendance-dialog-title">
          {editing ? "Edit attendance" : "Mark attendance"}
        </h2>
        <p className="mt-1 text-sm text-muted">
          <span className="font-semibold text-ink">{target.employee.name}</span> · {target.employee.employeeCode} ·{" "}
          {formatDate(target.date)}
        </p>
        <p className="mt-3 rounded-2xl border border-line bg-canvas px-4 py-3 text-sm leading-relaxed text-muted">
          {editing?.manualEntry
            ? "This attendance was marked from the dashboard. Fix the times or set a check-out."
            : editing
              ? "Fix the times if the app could not record them. The check-in location stays as the app sent it."
              : "Use this when the employee came to work but could not check in from the app. It is saved as marked by you."}
        </p>

        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <Field label="Check-in time">
            <input
              autoFocus
              className="input"
              onChange={(e) => setCheckIn(e.target.value)}
              required
              type="time"
              value={checkIn}
            />
          </Field>
          <Field label="Check-out time">
            <input className="input" onChange={(e) => setCheckOut(e.target.value)} type="time" value={checkOut} />
          </Field>
        </div>
        <p className="mt-2 text-xs text-muted">
          {isToday
            ? "Leave check-out empty if they are still on duty. Duty closes automatically at 8:00 PM."
            : "Leave check-out empty to close the day at 8:00 PM automatically."}
        </p>

        <div className="mt-4 grid gap-4">
          <Field label="Project">
            <select className="select" onChange={(e) => setProjectId(e.target.value)} value={projectId}>
              {editing ? null : <option value="">Their assigned project</option>}
              {editing && !editing.project ? <option value="">No project</option> : null}
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Reason (optional)">
            <input
              className="input"
              maxLength={300}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. App was not opening on their phone"
              value={note}
            />
          </Field>
        </div>

        <div className="mt-4">
          <ErrorText message={error} />
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
          {editing?.manualEntry ? (
            <button className="btn btn-ghost text-danger" disabled={busy} onClick={remove} type="button">
              {confirmRemove ? "Click again to remove" : "Remove attendance"}
            </button>
          ) : (
            <span />
          )}
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-ghost" disabled={busy} onClick={onClose} type="button">
              Cancel
            </button>
            <button className="btn btn-primary" disabled={busy} type="submit">
              {busy ? "Saving…" : editing ? "Save changes" : "Mark present"}
            </button>
          </div>
        </div>
      </form>
    </div>,
    document.body
  );
}
