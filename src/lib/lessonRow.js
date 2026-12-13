// Pure row-building for scheduled lessons (same fields and rules as Add lesson).

// Same rule as Add lesson: after today -> scheduled, not done; before today -> completed and
// done (so it counts toward billing); today -> completed status but still needs "Mark as done".
export function lessonStatusFor(date, today) {
  if (date > today) return { status: "scheduled", is_completed: false };
  return { status: "completed", is_completed: date < today };
}

// Rate / duration / subject cascade: the chosen subject first, then the student.
export function resolveDefaults(student, subject) {
  return {
    rate: subject?.hourly_rate ?? student?.hourly_rate ?? null,
    rateType: subject?.rate_type ?? "hourly",
    durationHours: subject?.lesson_duration_hours ?? student?.lesson_duration_hours ?? null,
    subjectText: subject?.subject ?? student?.subject ?? null,
  };
}

export function buildLessonRow({ tutorId, student, subject, date, time, durationMinutes, today }) {
  const d = resolveDefaults(student, subject);
  return {
    tutor_id: tutorId,
    student_id: student.id,
    student_subject_id: subject?.id ?? null,
    subject: d.subjectText,
    lesson_date: date,
    lesson_time: time || null,
    duration_minutes: durationMinutes,
    rate: d.rate,
    rate_type: d.rateType,
    lesson_mode: "f2f",
    ...lessonStatusFor(date, today),
    student_name_snapshot: student.name ?? null,
  };
}
