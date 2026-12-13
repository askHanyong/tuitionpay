import { useEffect, useMemo, useState } from "react";
import { useConfirmDialog } from "../hooks/useConfirmDialog";
import { supabase } from "../lib/supabase";
import { loadClosedMonths } from "../lib/closedMonths";
import { monthLabelFromStr } from "../lib/statement";
import { sgtTodayKey } from "../lib/monthClose";
import { useAuth } from "../contexts/AuthContext";
import { useToast } from "../contexts/ToastContext";
import { useTerms } from "../contexts/TerminologyContext";
import { formatDate } from "../utils/dateFormat";
import {
  WEEKDAYS,
  closedMonthCheck,
  findOverlap,
  generateSlotDates,
  holidayName,
  isDateKey,
  isPastDate,
  monthBounds,
  validateSlots,
  weekdayIndex,
} from "../lib/scheduleMonth";
import {
  buildLessonRow,
  getTutorGoogleTokens,
  googleSlotBusy,
  pushLessonToCalendar,
  resolveDefaults,
} from "../lib/lessonScheduling";

const inputClass =
  "w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-[#5ecfaa] focus:outline-none focus:ring-1 focus:ring-[#5ecfaa]";

const timeLabel = (time) => {
  if (!time) return "";
  const [h, m] = time.split(":");
  const hour = Number(h);
  return `${hour % 12 || 12}:${(m ?? "00").padStart(2, "0")}${hour >= 12 ? "pm" : "am"}`;
};
const dayLabel = (date) => {
  const idx = weekdayIndex(date);
  return idx === null ? date : `${WEEKDAYS[idx].slice(0, 3)}, ${formatDate(date)}`;
};
const hoursLabel = (minutes) => `${Number((minutes / 60).toFixed(2))}h`;

const itemKey = (i) => `${i.date}|${i.time}`;

// Props: student (optional) and/or students (optional list: shows a student picker, used by the
// Calendar header button). onScheduled runs after lessons are saved.
export default function ScheduleLessonsModal({ student: studentProp = null, students = null, onClose, onScheduled }) {
  const { user } = useAuth();
  const [choose, confirmDialog] = useConfirmDialog();
  const { showToast } = useToast();
  const terms = useTerms();

  const [student, setStudent] = useState(studentProp);
  const [subjects, setSubjects] = useState([]);
  const [subjectId, setSubjectId] = useState("");
  // One entry per weekday: { on, time, hours } (hours "" = use the default duration)
  const [slotState, setSlotState] = useState(() =>
    Object.fromEntries(WEEKDAYS.map((d, i) => [d, { on: i === 0, time: "09:00", hours: "" }])),
  );
  const [frequency, setFrequency] = useState("weekly");
  const [rangeMode, setRangeMode] = useState("month"); // "month" | "count" | "date"
  const [month, setMonth] = useState(() => sgtTodayKey().slice(0, 7));
  const [startDate, setStartDate] = useState(() => sgtTodayKey());
  const [occurrenceCount, setOccurrenceCount] = useState(10);
  const [endDate, setEndDate] = useState("");

  const [step, setStep] = useState("form"); // "form" | "preview" | "result"
  const [preview, setPreview] = useState([]);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null); // { created, failed: [{lesson}] }
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    if (!student?.id || !user?.id) return undefined;
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from("student_subjects")
        .select("*")
        .eq("student_id", student.id)
        .eq("tutor_id", user.id)
        .order("created_at", { ascending: true });
      if (cancelled) return;
      setSubjects(data ?? []);
      setSubjectId(data?.[0]?.id ?? "");
    })();
    return () => {
      cancelled = true;
    };
  }, [student?.id, user?.id]);

  const subject = subjects.find((s) => s.id === subjectId) ?? null;
  const defaults = resolveDefaults(student, subject);
  const defaultHours = defaults.durationHours == null ? "" : Number(defaults.durationHours);

  const slots = useMemo(
    () =>
      WEEKDAYS.filter((d) => slotState[d].on).map((d) => ({
        day: d,
        time: slotState[d].time,
        hours: slotState[d].hours !== "" ? slotState[d].hours : defaultHours,
      })),
    [slotState, defaultHours],
  );

  const setSlot = (day, patch) => setSlotState((s) => ({ ...s, [day]: { ...s[day], ...patch } }));

  const monthRange = monthBounds(month);

  const handlePreview = async () => {
    setError(null);
    if (!student) return setError(`Pick a ${terms.student.toLowerCase()} first.`);
    const slotError = validateSlots(slots);
    if (slotError) return setError(slotError);

    let gen;
    if (rangeMode === "month") {
      if (!monthRange) return setError("Pick a month and year.");
      gen = { startDate: monthRange.start, endDate: monthRange.end };
    } else if (rangeMode === "count") {
      if (!isDateKey(startDate)) return setError("Pick a start date.");
      if (!(Number(occurrenceCount) >= 1)) return setError(`Enter how many ${terms.lessons.toLowerCase()} to schedule.`);
      gen = { startDate, count: Number(occurrenceCount) };
    } else {
      if (!isDateKey(startDate)) return setError("Pick a start date.");
      if (!isDateKey(endDate)) return setError("Pick an end date.");
      if (endDate < startDate) return setError("End date must be on or after the start date.");
      gen = { startDate, endDate };
    }
    const dates = generateSlotDates({ ...gen, slots, frequency });
    if (dates.length === 0) return setError(`No ${terms.lessons.toLowerCase()} fall in that range.`);

    setChecking(true);
    try {
      // Closed months: block (also when the list cannot be read).
      const closed = closedMonthCheck(
        dates.map((d) => d.date),
        await loadClosedMonths(user.id),
      );
      if (closed.unknown) {
        return setError("Couldn't check whether these months are closed, so nothing was scheduled. Please try again.");
      }
      if (closed.months.length > 0) {
        return setError(
          `${closed.months.map(monthLabelFromStr).join(", ")} ${closed.months.length === 1 ? "is" : "are"} closed, so ${terms.lessons.toLowerCase()} can't be added there. Reopen it in Month-end close first, or pick other dates.`,
        );
      }

      const first = dates[0].date;
      const last = dates[dates.length - 1].date;
      const { data: around, error: lookupError } = await supabase
        .from("lessons")
        .select("id, student_id, lesson_date, lesson_time, duration_minutes, student_name_snapshot")
        .eq("tutor_id", user.id)
        .gte("lesson_date", first)
        .lte("lesson_date", last);
      if (lookupError) return setError(lookupError.message);
      const lessonsAround = around ?? [];
      const mine = new Set(lessonsAround.filter((l) => l.student_id === student.id).map((l) => l.lesson_date));
      const others = lessonsAround.filter((l) => l.student_id !== student.id);
      const today = sgtTodayKey();

      const items = dates.map((d) => {
        const already = mine.has(d.date);
        const clash = already ? null : findOverlap(d, others);
        const past = isPastDate(d.date, today);
        return {
          ...d,
          already,
          clash: clash ? `${clash.student_name_snapshot || "another lesson"} ${timeLabel(clash.lesson_time?.slice(0, 5))}` : null,
          past,
          holiday: holidayName(d.date),
          googleBusy: null,
          // Unticked by default: already scheduled, clashes, past dates.
          selected: !already && !clash && !past,
        };
      });
      setPreview(items);
      setStep("preview");

      // Google Calendar clashes: warning only, rows stay ticked. Runs after the list is shown.
      const tokens = await getTutorGoogleTokens(user.id).catch(() => null);
      if (tokens?.access_token) {
        for (const it of items) {
          if (it.already || it.past) continue;
          const busy = await googleSlotBusy({ userId: user.id, date: it.date, time: it.time, durationMinutes: it.durationMinutes });
          if (busy) setPreview((prev) => prev.map((p) => (itemKey(p) === itemKey(it) ? { ...p, googleBusy: true } : p)));
        }
      }
    } finally {
      setChecking(false);
    }
  };

  const toggle = (key) =>
    setPreview((prev) => prev.map((p) => (itemKey(p) === key && !p.already ? { ...p, selected: !p.selected } : p)));

  const chosen = preview.filter((p) => p.selected && !p.already);

  const syncLessons = async (lessons) => {
    const failed = [];
    for (const lesson of lessons) {
      const r = await pushLessonToCalendar({ userId: user.id, student, subjectText: lesson.subject, lesson });
      if (!r.ok && r.reason !== "not connected") failed.push(lesson);
    }
    return failed;
  };

  const handleConfirm = async () => {
    setSaving(true);
    setError(null);
    try {
      const closed = closedMonthCheck(
        chosen.map((c) => c.date),
        await loadClosedMonths(user.id),
      );
      if (closed.unknown) return setError("Couldn't check whether these months are closed, so nothing was scheduled. Please try again.");
      if (closed.months.length > 0) {
        return setError(`${closed.months.map(monthLabelFromStr).join(", ")} is closed, so nothing was scheduled.`);
      }
      const pastChosen = chosen.filter((c) => c.past);
      if (pastChosen.length > 0) {
        const ok = await choose({
          title: "Log past dates as done?",
          body: `${pastChosen.length} of these ${pastChosen.length === 1 ? "date is" : "dates are"} in the past. ${pastChosen.length === 1 ? "It" : "They"} will be saved as completed ${terms.lessons.toLowerCase()} and count toward billing, the same as adding a past ${terms.lesson.toLowerCase()}.`,
          actions: [{ key: "ok", label: "Log them as done" }],
        });
        if (ok !== "ok") return;
      }
      const today = sgtTodayKey();
      const rows = chosen.map((c) =>
        buildLessonRow({ tutorId: user.id, student, subject, date: c.date, time: c.time, durationMinutes: c.durationMinutes, today }),
      );
      // One insert: all lessons are saved, or none are.
      const { data, error: insertError } = await supabase.from("lessons").insert(rows).select();
      if (insertError) throw insertError;
      const inserted = data ?? [];
      onScheduled?.();

      const failed = await syncLessons(inserted);
      setResult({ created: inserted.length, failed });
      if (failed.length === 0) {
        showToast(`✅ ${inserted.length} ${inserted.length === 1 ? terms.lesson.toLowerCase() : terms.lessons.toLowerCase()} scheduled.`);
        onClose();
      } else {
        setStep("result");
      }
    } catch (err) {
      setError(err.message);
      showToast(err.message, "error");
    } finally {
      setSaving(false);
    }
  };

  const handleRetry = async () => {
    setRetrying(true);
    try {
      // Only lessons that still have no calendar event.
      const failed = await syncLessons(result.failed);
      setResult((r) => ({ ...r, failed }));
      if (failed.length === 0) {
        showToast("All events synced to Google Calendar.");
        onClose();
      }
    } finally {
      setRetrying(false);
    }
  };

  const pickerMode = Array.isArray(students);

  return (
    <>
      {confirmDialog}
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
        <div
          className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl bg-white p-5 shadow-xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-base font-semibold text-gray-900">
              Schedule {terms.lessons.toLowerCase()}
              {student ? ` for ${student.name}` : ""}
            </h2>
            <button onClick={onClose} aria-label="Close" className="text-gray-400 hover:text-gray-600">
              ✕
            </button>
          </div>

          {step === "form" && (
            <div className="space-y-4">
              {pickerMode && (
                <div>
                  <label className="mb-1 block text-sm font-medium text-gray-700">{terms.student}</label>
                  <select
                    value={student?.id ?? ""}
                    onChange={(e) => {
                      setStudent(students.find((s) => s.id === e.target.value) ?? null);
                      setSlotState((s) => Object.fromEntries(WEEKDAYS.map((d) => [d, { ...s[d], hours: "" }])));
                    }}
                    className={inputClass}
                  >
                    <option value="">Choose a {terms.student.toLowerCase()}…</option>
                    {students.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {subjects.length > 1 && (
                <div>
                  <label className="mb-1 block text-sm font-medium text-gray-700">Subject</label>
                  <select value={subjectId} onChange={(e) => setSubjectId(e.target.value)} className={inputClass}>
                    {subjects.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.subject}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <p className="mb-1 text-sm font-medium text-gray-700">Days, start time and duration</p>
                <div className="space-y-2 rounded-md border border-gray-200 p-3">
                  {WEEKDAYS.map((d) => (
                    <div key={d} className="flex flex-wrap items-center gap-2">
                      <label className="flex w-28 items-center gap-2 text-sm text-gray-700">
                        <input
                          type="checkbox"
                          checked={slotState[d].on}
                          onChange={(e) => setSlot(d, { on: e.target.checked })}
                          className="h-4 w-4 rounded border-gray-300 text-[#5ecfaa] focus:ring-[#5ecfaa]"
                        />
                        {d}
                      </label>
                      {slotState[d].on && (
                        <>
                          <input
                            type="time"
                            aria-label={`${d} start time`}
                            value={slotState[d].time}
                            onChange={(e) => setSlot(d, { time: e.target.value })}
                            className="rounded-md border border-gray-300 px-2 py-1.5 text-sm"
                          />
                          <input
                            type="number"
                            aria-label={`${d} duration in hours`}
                            min="0.25"
                            step="0.25"
                            placeholder={defaultHours === "" ? "hours" : String(defaultHours)}
                            value={slotState[d].hours}
                            onChange={(e) => setSlot(d, { hours: e.target.value })}
                            className="w-20 rounded-md border border-gray-300 px-2 py-1.5 text-sm"
                          />
                          <span className="text-xs text-gray-500">hours</span>
                        </>
                      )}
                    </div>
                  ))}
                </div>
                <p className="mt-1 text-xs text-gray-500">
                  Leave hours blank to use {defaultHours === "" ? "the default (set it in the profile or type it here)" : `${defaultHours}h`}.
                  {defaults.rate != null && ` Rate: $${defaults.rate}/${defaults.rateType === "per_session" ? "session" : "hr"}.`}
                </p>
              </div>

              <div>
                <label className="mb-1 block text-sm font-medium text-gray-700">Frequency</label>
                <select value={frequency} onChange={(e) => setFrequency(e.target.value)} className={inputClass}>
                  <option value="weekly">Weekly</option>
                  <option value="fortnightly">Fortnightly</option>
                </select>
              </div>

              <div className="space-y-2 rounded-md border border-gray-200 p-3">
                <label className="flex items-center gap-2 text-sm font-medium text-gray-700">
                  <input type="radio" name="rangeMode" checked={rangeMode === "month"} onChange={() => setRangeMode("month")} className="h-4 w-4 text-[#5ecfaa]" />
                  Whole month
                </label>
                {rangeMode === "month" && (
                  <div className="ml-6">
                    <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className={inputClass} />
                    {monthRange && (
                      <p className="mt-1 text-xs text-gray-500">
                        {formatDate(monthRange.start)} to {formatDate(monthRange.end)}
                      </p>
                    )}
                  </div>
                )}
                <label className="flex items-center gap-2 text-sm font-medium text-gray-700">
                  <input type="radio" name="rangeMode" checked={rangeMode === "count"} onChange={() => setRangeMode("count")} className="h-4 w-4 text-[#5ecfaa]" />
                  Start date, then a number of {terms.lessons.toLowerCase()}
                </label>
                {rangeMode === "count" && (
                  <div className="ml-6 space-y-2">
                    <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className={inputClass} />
                    <input
                      type="number"
                      min={1}
                      value={occurrenceCount}
                      onChange={(e) => setOccurrenceCount(parseInt(e.target.value, 10) || "")}
                      className="w-32 rounded-md border border-gray-300 px-3 py-2 text-sm"
                    />
                  </div>
                )}
                <label className="flex items-center gap-2 text-sm font-medium text-gray-700">
                  <input type="radio" name="rangeMode" checked={rangeMode === "date"} onChange={() => setRangeMode("date")} className="h-4 w-4 text-[#5ecfaa]" />
                  Start date to end date
                </label>
                {rangeMode === "date" && (
                  <div className="ml-6 space-y-2">
                    <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className={inputClass} />
                    <input type="date" value={endDate} min={startDate} onChange={(e) => setEndDate(e.target.value)} className={inputClass} />
                  </div>
                )}
              </div>

              {error && <p className="text-sm text-red-600">{error}</p>}

              <div className="flex justify-end gap-2">
                <button type="button" onClick={onClose} className="min-h-11 rounded-md border border-gray-300 px-4 text-sm font-medium text-gray-700 hover:bg-gray-100">
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handlePreview}
                  disabled={checking || !student}
                  className="min-h-11 rounded-md bg-[#1b2d4f] px-4 text-sm font-medium text-white transition hover:bg-[#15243f] disabled:opacity-50"
                >
                  {checking ? "Checking..." : "Preview"}
                </button>
              </div>
            </div>
          )}

          {step === "preview" && (
            <div className="space-y-4">
              <p className="text-sm font-medium text-gray-900">
                {terms.lessons} to be scheduled ({preview.length} dates):
              </p>
              <p className="text-xs text-gray-500">
                Tick the ones to create. Dates with a clash, dates already scheduled and past dates start unticked.
              </p>
              <ul className="max-h-72 space-y-2 overflow-y-auto">
                {preview.map((p) => (
                  <li
                    key={itemKey(p)}
                    className={`rounded-md border px-3 py-2 text-sm ${
                      p.already ? "border-gray-200 bg-gray-100 opacity-70" : p.clash ? "border-amber-200 bg-amber-50" : "border-gray-100 bg-gray-50"
                    }`}
                  >
                    <label className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        checked={p.selected}
                        disabled={p.already}
                        onChange={() => toggle(itemKey(p))}
                        className="mt-0.5 h-4 w-4 rounded border-gray-300 text-[#5ecfaa] focus:ring-[#5ecfaa]"
                      />
                      <span className="flex-1">
                        <span className="text-gray-800">
                          {dayLabel(p.date)} · {timeLabel(p.time)} · {hoursLabel(p.durationMinutes)}
                        </span>
                        <span className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 text-xs">
                          {p.already && <span className="font-medium text-gray-600">Already scheduled</span>}
                          {p.clash && <span className="font-medium text-amber-800">Clashes with {p.clash}</span>}
                          {p.googleBusy && <span className="text-amber-700">Busy in Google Calendar</span>}
                          {p.past && <span className="font-medium text-gray-600">Past</span>}
                          {p.holiday && <span className="text-blue-700">Public holiday: {p.holiday}</span>}
                        </span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>

              {error && <p className="text-sm text-red-600">{error}</p>}

              <div className="flex items-center justify-between gap-2">
                <p className="text-sm text-gray-700">
                  <span className="font-semibold">{chosen.length}</span>{" "}
                  {chosen.length === 1 ? terms.lesson.toLowerCase() : terms.lessons.toLowerCase()} will be created
                </p>
                <div className="flex gap-2">
                  <button type="button" onClick={() => setStep("form")} className="min-h-11 rounded-md border border-gray-300 px-4 text-sm font-medium text-gray-700 hover:bg-gray-100">
                    Back
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirm}
                    disabled={saving || chosen.length === 0}
                    className="min-h-11 rounded-md bg-[#1b2d4f] px-4 text-sm font-medium text-white transition hover:bg-[#15243f] disabled:opacity-50"
                  >
                    {saving ? "Scheduling..." : "Confirm and Schedule"}
                  </button>
                </div>
              </div>
            </div>
          )}

          {step === "result" && result && (
            <div className="space-y-4">
              <p className="text-sm text-gray-900">
                ✅ {result.created} {result.created === 1 ? terms.lesson.toLowerCase() : terms.lessons.toLowerCase()} saved.{" "}
                {result.created - result.failed.length} synced to Google Calendar.
              </p>
              <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                {result.failed.length} didn&apos;t sync: {result.failed.map((l) => dayLabel(l.lesson_date)).join(", ")}. The {terms.lessons.toLowerCase()} are saved;
                only the calendar events are missing. If this keeps happening, reconnect Google Calendar in Settings.
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={onClose} className="min-h-11 rounded-md border border-gray-300 px-4 text-sm font-medium text-gray-700 hover:bg-gray-100">
                  Done
                </button>
                <button
                  type="button"
                  onClick={handleRetry}
                  disabled={retrying}
                  className="min-h-11 rounded-md bg-[#1b2d4f] px-4 text-sm font-medium text-white transition hover:bg-[#15243f] disabled:opacity-50"
                >
                  {retrying ? "Retrying..." : "Retry sync"}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
