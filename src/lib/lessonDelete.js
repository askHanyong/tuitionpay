// Deleting a lesson that is on a paid or written-off notice (Lumina cash statement,
// Phase 0c). The notice keeps its amount whatever happens to its lessons, so the
// tutor is warned first. (A pending close-off notice is fixed up by the database,
// migration 066.) Practice students are skipped.
import { supabase } from "./supabase";
import { formatSGD } from "./paymentNotice";
import { fmtDayShort } from "./closeoffFormat";

const STATES = { paid: "paid", waived: "written off" };

// Pure: the warning text for lessons that sit on settled notices, WITHOUT the final
// "Delete anyway?" question (the inline boxes have a button for that).
// `rows` come from findSettledNoticeLessons. Returns null when there is nothing to warn about.
export function buildSettledDeleteBody(rows) {
  if (!rows.length) return null;
  const describe = (c) => {
    const state = STATES[c.status];
    const when =
      c.status === "paid" && c.paid_at
        ? `, paid ${fmtDayShort(String(c.paid_at).slice(0, 10))}`
        : c.status === "waived" && c.waived_at
          ? `, written off ${fmtDayShort(String(c.waived_at).slice(0, 10))}`
          : "";
    return `${fmtDayShort(c.period_start)} – ${fmtDayShort(c.period_end)}, ${formatSGD(Number(c.amount_due))}${when || ` (${state})`}`;
  };
  const many = rows.length > 1;
  const tail =
    (many
      ? "Deleting them will not change those notices, so their totals will no longer match their lessons.\n\n"
      : "Deleting the lesson will not change that notice, so its total will no longer match its lessons.\n\n") +
    `If you're moving or fixing ${many ? "these lessons" : "this lesson"}, edit ${many ? "them" : "it"} instead of deleting and re-adding ${many ? "them" : "it"}.`;
  if (rows.length === 1) {
    const r = rows[0];
    const who = r.student ? `${r.student}'s lesson on ${fmtDayShort(r.lesson_date)}` : "This lesson";
    return `${who} is on a payment notice that is already ${STATES[r.notice.status]}: ${describe(r.notice)}.\n\n${tail}`;
  }
  const notices = [...new Map(rows.map((r) => [r.notice.id, r.notice])).values()];
  const list = notices.slice(0, 4).map((c) => `• ${describe(c)}`).join("\n");
  const more = notices.length > 4 ? `\n• and ${notices.length - 4} more` : "";
  return `${rows.length} of these lessons are on payment notices that are already paid or written off:\n${list}${more}\n\n${tail}`;
}

// The same text as a window.confirm question (used where there is no inline box).
export function buildSettledDeleteMessage(rows) {
  const body = buildSettledDeleteBody(rows);
  return body ? `${body}\n\nDelete anyway?` : null;
}

// Lessons (of non-practice students) on a paid / written-off notice.
export async function findSettledNoticeLessons(tutorId, lessonIds) {
  const ids = [...new Set((lessonIds ?? []).filter(Boolean))];
  if (ids.length === 0) return [];
  const rows = [];
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await supabase
      .from("lessons")
      .select(
        "id, lesson_date, payment_cycle_id, students(name, is_practice), payment_cycles(id, status, amount_due, paid_at, waived_at, period_start, period_end)",
      )
      .eq("tutor_id", tutorId)
      .in("id", ids.slice(i, i + 100));
    if (error) throw error;
    rows.push(...(data ?? []));
  }
  return rows
    .filter((l) => l.payment_cycles && STATES[l.payment_cycles.status] && !l.students?.is_practice)
    .map((l) => ({ lesson_date: l.lesson_date, student: l.students?.name ?? "", notice: l.payment_cycles }));
}

// Resolves true when the delete may go ahead. Shows window.confirm only when a lesson
// is on a settled notice. If the check itself fails the tutor is asked (never silent).
// `ask(body)` (optional) is an in-app dialog resolving true/false; default window.confirm.
export async function confirmDeleteOnSettledNotice({ tutorId, lessonIds, ask }) {
  if (!tutorId) return true;
  let rows;
  try {
    rows = await findSettledNoticeLessons(tutorId, lessonIds);
  } catch (e) {
    console.error("[lessonDelete] could not check the lesson's notice", e);
    const q = "Couldn't check whether this lesson is on a paid notice. Delete anyway?";
    return ask ? ask(q) : window.confirm(q);
  }
  const body = buildSettledDeleteBody(rows);
  if (!body) return true;
  return ask ? ask(body) : window.confirm(`${body}\n\nDelete anyway?`);
}
