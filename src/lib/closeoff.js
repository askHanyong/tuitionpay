// Close-off ("Bill now") helpers (Lumina cash statement, Phase 0a).
// The close-off notice only ever attaches completed lessons. Before it runs we
// look for lessons dated today or earlier that are not marked done, and let the
// tutor mark them done and include them, so nothing is left behind and billed
// twice later.
import { supabase } from "./supabase";
import { confirmClosedMonthChange } from "./closedMonths";
import { todaySgt } from "./paidDate";
import { fmtDayShort } from "./closeoffFormat";

// Not-done, not-cancelled, unbilled lessons dated today (Singapore) or earlier.
export async function findUndoneLessons(tutorId, studentId) {
  const { data, error } = await supabase
    .from("lessons")
    .select("id, lesson_date, status")
    .eq("tutor_id", tutorId)
    .eq("student_id", studentId)
    .eq("is_completed", false)
    .is("payment_cycle_id", null)
    .lte("lesson_date", todaySgt())
    .order("lesson_date", { ascending: true });
  if (error) throw error;
  return (data ?? []).filter((l) => l.status !== "cancelled");
}

// Resolves { ok: false } when the tutor backs out, otherwise
// { ok: true, includeIds } (ids to mark done and include; usually empty).
export async function prepareCloseoff({ tutorId, studentId, studentName }) {
  let undone;
  try {
    undone = await findUndoneLessons(tutorId, studentId);
  } catch (e) {
    console.error("[closeoff] could not check for lessons not marked done", e);
    const go = window.confirm(
      "Couldn't check for lessons that aren't marked done. Bill only the lessons already marked done?",
    );
    return { ok: go, includeIds: [] };
  }
  if (undone.length === 0) return { ok: true, includeIds: [] };

  const dates = undone.map((l) => fmtDayShort(l.lesson_date)).join(", ");
  const n = undone.length;
  const include = window.confirm(
    `${studentName} has ${n} lesson${n === 1 ? "" : "s"} dated today or earlier that ${n === 1 ? "isn't" : "aren't"} marked done: ${dates}.\n\nMark ${n === 1 ? "it" : "them"} done and include ${n === 1 ? "it" : "them"} in this notice?\n\nOK = mark done and include. Cancel = more options.`,
  );
  if (include) {
    // Marking lessons done changes lessons in whatever month they fall in.
    const okClosed = await confirmClosedMonthChange({
      tutorId,
      kind: "lesson",
      dateKeys: undone.map((l) => l.lesson_date),
    });
    if (!okClosed) return { ok: false, includeIds: [] };
    return { ok: true, includeIds: undone.map((l) => l.id) };
  }
  const without = window.confirm(
    `Bill only the lessons already marked done, and leave ${n === 1 ? "that lesson" : "those lessons"} out?\n\n${n === 1 ? "It" : "They"} will need to be billed separately later.\n\nOK = bill without ${n === 1 ? "it" : "them"}. Cancel = stop.`,
  );
  return { ok: without, includeIds: [] };
}

// Calls the close-off function. The extra argument is only sent when there are
// lessons to include, so a plain close-off works with or without migration 065.
export function closeoffRpc(studentId, includeIds = []) {
  return supabase.rpc(
    "create_manual_closeout_cycle",
    includeIds.length > 0
      ? { p_student_id: studentId, p_include_lesson_ids: includeIds }
      : { p_student_id: studentId },
  );
}
