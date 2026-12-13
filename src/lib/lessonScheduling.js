// Shared by the "Schedule lessons" screen: building lesson rows the way Add lesson does, and
// pushing them to Google Calendar. (Extracted from ScheduleLessonsModal; Add lesson itself and
// booking requests are untouched.)
import { supabase } from "./supabase";
import { createCalendarEvent, findCalendarConflict, getValidAccessToken } from "./googleCalendar";
import { sgtDateTime } from "./scheduleMonth";
export { buildLessonRow, lessonStatusFor, resolveDefaults } from "./lessonRow";

export async function getTutorGoogleTokens(tutorId) {
  const { data: tutor } = await supabase.from("tutors").select("google_calendar_tokens").eq("id", tutorId).single();
  return tutor?.google_calendar_tokens ?? null;
}

// Pushes one saved lesson to Google Calendar (two attempts) and stores google_event_id.
// Tokens are fetched fresh each time so a refreshed token mid-batch is picked up.
// Returns { ok } or { ok: false, reason }.
export async function pushLessonToCalendar({ userId, student, subjectText, lesson }) {
  const tokens = await getTutorGoogleTokens(userId);
  if (!tokens?.access_token) return { ok: false, reason: "not connected" };
  const start = sgtDateTime(lesson.lesson_date, lesson.lesson_time ?? "09:00");
  const end = sgtDateTime(lesson.lesson_date, lesson.lesson_time ?? "09:00", Number(lesson.duration_minutes) || 0);
  if (!start || !end) return { ok: false, reason: "invalid lesson date or time" };

  const attempt = async () => {
    const accessToken = await getValidAccessToken(userId, tokens);
    const event = await createCalendarEvent(accessToken, {
      summary: `${student.name} — ${subjectText || "Lesson"}`,
      description: `Lesson for ${student.name}`,
      location: student.address || undefined,
      start,
      end,
    });
    await supabase.from("lessons").update({ google_event_id: event.id }).eq("id", lesson.id).eq("tutor_id", userId);
  };
  try {
    await attempt();
    return { ok: true };
  } catch {
    try {
      await attempt();
      return { ok: true };
    } catch (err) {
      console.error(`Calendar sync failed for lesson ${lesson.lesson_date}:`, err);
      return { ok: false, reason: err?.message ?? "unknown error" };
    }
  }
}

// Whether a time slot is busy in Google Calendar. null = could not check / not connected.
export async function googleSlotBusy({ userId, date, time, durationMinutes }) {
  try {
    const tokens = await getTutorGoogleTokens(userId);
    if (!tokens?.access_token) return null;
    const start = sgtDateTime(date, time);
    const end = sgtDateTime(date, time, durationMinutes);
    if (!start || !end) return null;
    const accessToken = await getValidAccessToken(userId, tokens);
    return Boolean(await findCalendarConflict(accessToken, start, end));
  } catch {
    return null;
  }
}
