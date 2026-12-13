import test from "node:test";
import assert from "node:assert/strict";
import {
  WEEKDAYS, addDaysKey, closedMonthCheck, findOverlap, generateSlotDates, holidayName, isDateKey,
  isPastDate, monthBounds, sgtDateTime, timeToMinutes, validateSlots, weekdayIndex,
} from "../src/lib/scheduleMonth.js";
import { buildLessonRow, lessonStatusFor, resolveDefaults } from "../src/lib/lessonRow.js";

const MON4 = { day: "Monday", time: "16:00", hours: 1.5 };
const THU7 = { day: "Thursday", time: "19:00", hours: 1 };

test("whole month, Mon 4pm 1.5h + Thu 7pm 1h (Nov 2026)", () => {
  const b = monthBounds("2026-11");
  assert.deepEqual(b, { start: "2026-11-01", end: "2026-11-30" });
  const d = generateSlotDates({ startDate: b.start, endDate: b.end, slots: [MON4, THU7] });
  assert.deepEqual(d.map((x) => `${x.date} ${x.time} ${x.durationMinutes}`), [
    "2026-11-02 16:00 90", "2026-11-05 19:00 60", "2026-11-09 16:00 90", "2026-11-12 19:00 60",
    "2026-11-16 16:00 90", "2026-11-19 19:00 60", "2026-11-23 16:00 90", "2026-11-26 19:00 60", "2026-11-30 16:00 90",
  ]);
});
test("month bounds incl. leap February and year end", () => {
  assert.equal(monthBounds("2028-02").end, "2028-02-29");
  assert.equal(monthBounds("2027-02").end, "2027-02-28");
  assert.equal(monthBounds("2026-12").end, "2026-12-31");
});
test("fortnightly and count", () => {
  const f = generateSlotDates({ startDate: "2026-11-01", endDate: "2026-11-30", slots: [MON4], frequency: "fortnightly" });
  assert.deepEqual(f.map((x) => x.date), ["2026-11-02", "2026-11-16", "2026-11-30"]);
  const c = generateSlotDates({ startDate: "2026-11-01", count: 3, slots: [MON4, THU7] });
  assert.deepEqual(c.map((x) => x.date), ["2026-11-02", "2026-11-05", "2026-11-09"]);
});
test("weekday index is device-timezone independent", () => {
  assert.equal(weekdayIndex("2026-11-02"), 0);
  assert.equal(weekdayIndex("2026-11-08"), 6);
  assert.equal(addDaysKey("2026-12-31", 1), "2027-01-01");
  assert.equal(addDaysKey("2028-02-28", 1), "2028-02-29");
});

// ── empty / missing / half-filled values never throw ──
const BAD = [null, undefined, "", "2026-", "2026-13", "abc", "2026-02-30", 5, {}, []];
test("empty and malformed values do not throw", () => {
  for (const v of BAD) {
    assert.doesNotThrow(() => monthBounds(v));
    assert.equal(monthBounds(v), null);
    assert.equal(isDateKey(v), false);
    assert.equal(addDaysKey(v, 1), null);
    assert.equal(weekdayIndex(v), null);
    assert.equal(holidayName(v), null);
    assert.equal(sgtDateTime(v, "09:00"), null);
    assert.equal(timeToMinutes(v), null);
    assert.equal(isPastDate(v, "2026-12-13"), false);
    assert.deepEqual(generateSlotDates({ startDate: v, endDate: v, slots: [MON4] }), []);
    assert.deepEqual(generateSlotDates({ startDate: "2026-11-01", endDate: "2026-11-30", slots: v }), []);
    assert.ok(Array.isArray(closedMonthCheck(v, new Set()).months));
  }
  assert.deepEqual(generateSlotDates({}), []);
  assert.deepEqual(generateSlotDates(), []);
  assert.deepEqual(generateSlotDates({ startDate: "2026-11-01", count: "", slots: [MON4] }), []);
  assert.deepEqual(generateSlotDates({ startDate: "2026-11-30", endDate: "2026-11-01", slots: [MON4] }), []);
  assert.equal(findOverlap({ date: "2026-11-02", time: "16:00", durationMinutes: 60 }, undefined), null);
  assert.equal(findOverlap(undefined, []), null);
  assert.equal(findOverlap({ date: "2026-11-02", time: "", durationMinutes: 60 }, [{ lesson_date: "2026-11-02", lesson_time: "16:00" }]), null);
  assert.doesNotThrow(() => resolveDefaults(undefined, undefined));
});
test("slot validation", () => {
  assert.match(validateSlots([]), /at least one/);
  assert.match(validateSlots(undefined), /at least one/);
  assert.match(validateSlots([{ day: "Monday", time: "", hours: 1 }]), /start time/);
  assert.match(validateSlots([{ day: "Monday", time: "16:00", hours: "" }]), /duration/);
  assert.match(validateSlots([{ day: "Monday", time: "16:00", hours: 0 }]), /duration/);
  assert.match(validateSlots([MON4, MON4]), /twice/);
  assert.equal(validateSlots([MON4, THU7]), null);
});

test("clash with another lesson: overlap only, same date", () => {
  const others = [{ lesson_date: "2026-11-02", lesson_time: "17:00:00", duration_minutes: 60, student_name_snapshot: "Samuel" }];
  assert.ok(findOverlap({ date: "2026-11-02", time: "16:00", durationMinutes: 90 }, others)); // 16:00-17:30 vs 17:00-18:00
  assert.equal(findOverlap({ date: "2026-11-02", time: "16:00", durationMinutes: 60 }, others), null); // ends 17:00 exactly
  assert.equal(findOverlap({ date: "2026-11-03", time: "17:00", durationMinutes: 60 }, others), null);
});
test("closed months block, and an unreadable list is 'unknown'", () => {
  assert.deepEqual(closedMonthCheck(["2026-10-05", "2026-11-02"], new Set(["2026-10"])), { unknown: false, months: ["2026-10"] });
  assert.deepEqual(closedMonthCheck(["2026-11-02"], new Set(["2026-10"])), { unknown: false, months: [] });
  assert.equal(closedMonthCheck(["2026-11-02"], null).unknown, true);
});
test("holidays are noted (MOM 2026/2027 incl. in lieu)", () => {
  assert.equal(holidayName("2026-11-09"), "Deepavali (in lieu)");
  assert.equal(holidayName("2027-02-08"), "Chinese New Year (in lieu)");
  assert.equal(holidayName("2026-11-10"), null);
});
test("past = strictly before today (Singapore)", () => {
  assert.equal(isPastDate("2026-12-12", "2026-12-13"), true);
  assert.equal(isPastDate("2026-12-13", "2026-12-13"), false);
});
test("Singapore date-time strings", () => {
  assert.equal(sgtDateTime("2026-11-05", "16:00", 90), "2026-11-05T17:30:00+08:00");
  assert.equal(sgtDateTime("2026-11-30", "23:30", 60), "2026-12-01T00:30:00+08:00");
  assert.equal(sgtDateTime("2026-11-05", undefined), "2026-11-05T09:00:00+08:00");
});

test("lesson row has the same fields and done/billable rule as Add lesson", () => {
  const student = { id: "s1", name: "Avani", subject: "Maths", hourly_rate: 150, lesson_duration_hours: 2 };
  const subject = { id: "sub1", subject: "Physics", hourly_rate: 180, rate_type: "per_session", lesson_duration_hours: 1.5 };
  const today = "2026-12-13";
  const row = (date, subj) => buildLessonRow({ tutorId: "t1", student, subject: subj, date, time: "16:00", durationMinutes: 90, today });
  const r = row("2026-12-20", subject);
  assert.deepEqual(Object.keys(r).sort(), [
    "duration_minutes", "is_completed", "lesson_date", "lesson_mode", "lesson_time", "rate", "rate_type", "status",
    "student_id", "student_name_snapshot", "student_subject_id", "subject", "tutor_id",
  ].sort());
  assert.deepEqual({ rate: r.rate, rate_type: r.rate_type, subject: r.subject, student_subject_id: r.student_subject_id }, { rate: 180, rate_type: "per_session", subject: "Physics", student_subject_id: "sub1" });
  const fallback = row("2026-12-20", null);
  assert.deepEqual({ rate: fallback.rate, rate_type: fallback.rate_type, subject: fallback.subject }, { rate: 150, rate_type: "hourly", subject: "Maths" });
  assert.deepEqual(lessonStatusFor("2026-12-20", today), { status: "scheduled", is_completed: false });
  assert.deepEqual(lessonStatusFor("2026-12-12", today), { status: "completed", is_completed: true });
  assert.deepEqual(lessonStatusFor("2026-12-13", today), { status: "completed", is_completed: false });
});
test("weekday list", () => assert.equal(WEEKDAYS.length, 7));
