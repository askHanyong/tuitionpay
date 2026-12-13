import test from "node:test";
import assert from "node:assert/strict";
import { examCountdown, examDateToMonthInput, examMonthToDate, formatExamMonth, schoolExamLine } from "../src/lib/examMonth.js";
import { sgtDateKey } from "../src/lib/monthClose.js";

test("month picker value is saved as the 1st", () => {
  assert.equal(examMonthToDate("2027-11"), "2027-11-01");
  assert.equal(examMonthToDate(""), null);
  assert.equal(examMonthToDate("2027-13"), null);
  assert.equal(examDateToMonthInput("2027-11-01"), "2027-11");
  assert.equal(examDateToMonthInput(null), "");
});
test("format", () => assert.equal(formatExamMonth("2027-11-01"), "Nov 2027"));
test("countdown", () => {
  assert.equal(examCountdown("2027-11-01", "2026-12-13"), "11 months to exam");
  assert.equal(examCountdown("2027-01-01", "2026-12-13"), "1 month to exam");
  assert.equal(examCountdown("2027-11-01", "2027-11-30"), "This month");
  assert.equal(examCountdown("2027-11-01", "2027-12-01"), null);
  assert.equal(examCountdown(null, "2026-12-13"), null);
});
test("uses Singapore time: 31 Dec 17:00 UTC is already January in Singapore", () => {
  const today = sgtDateKey(new Date("2026-12-31T17:00:00Z"));
  assert.equal(today, "2027-01-01");
  assert.equal(examCountdown("2027-01-01", today), "This month");
  assert.equal(examCountdown("2026-12-01", today), null);
});
test("line leaves out empty fields", () => {
  assert.equal(schoolExamLine({ school: "ACS (Independent)", final_exam_month: "2027-11-01" }), "ACS (Independent) · Final exam Nov 2027");
  assert.equal(schoolExamLine({ school: "ACS (Independent)", final_exam_month: null }), "ACS (Independent)");
  assert.equal(schoolExamLine({ school: " ", final_exam_month: "2027-11-01" }), "Final exam Nov 2027");
  assert.equal(schoolExamLine({ school: null, final_exam_month: null }), "");
});

// ── Empty / invalid input must never throw (the Students page crashed on this) ──
const EMPTY = [null, undefined, "", "   ", "2027-", "-11", "2027-13", "2027-00", "abc", 0, {}];
test("empty and half-filled values do not throw and mean 'no date'", () => {
  for (const v of EMPTY) {
    assert.doesNotThrow(() => examMonthToDate(v));
    assert.equal(examMonthToDate(v), null, `picker ${JSON.stringify(v)}`);
    assert.equal(examDateToMonthInput(v), "");
    assert.equal(formatExamMonth(v), "");
    assert.equal(examCountdown(v), null); // no todayKey given: default path
    assert.equal(examCountdown(v, "2026-12-13"), null);
    assert.equal(schoolExamLine({ school: null, final_exam_month: v }), "");
  }
});
test("countdown with a real date and no todayKey uses Singapore today without throwing", () => {
  assert.doesNotThrow(() => examCountdown("2099-01-01"));
  assert.match(examCountdown("2099-01-01"), /months to exam/);
});
test("schoolExamLine tolerates a missing student", () => {
  assert.equal(schoolExamLine(undefined), "");
  assert.equal(schoolExamLine(null), "");
});
