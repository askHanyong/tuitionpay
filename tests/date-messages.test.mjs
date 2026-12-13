import test from "node:test";
import assert from "node:assert/strict";
import { formatLessonDates } from "../src/lib/date.js";
import { formatSGTDate } from "../src/utils/sgt.js";
import { buildPaymentNoticeMessage } from "../src/lib/paymentNotice.js";
import { buildPaidReceiptMessage, buildPaymentRequestMessage } from "../src/lib/whatsapp.js";
import { DEFAULT_TEMPLATES, buildCombinedPeriod, renderTemplate } from "../src/lib/reminders.js";

test("lesson date lists carry the year", () => {
  assert.equal(formatLessonDates(["2026-11-03", "2026-11-10"]), "03-Nov-2026, 10-Nov-2026");
  assert.equal(formatLessonDates([]), "");
  assert.equal(formatLessonDates(null), "");
  assert.equal(formatLessonDates(undefined), "");
  assert.equal(formatLessonDates(["", null, "2026-11-03"]), "03-Nov-2026");
});
test("booking dates have a weekday", () => {
  assert.equal(formatSGTDate("2027-01-04"), "Mon, 04-Jan-2027");
  assert.equal(formatSGTDate("2026-09-05"), "Sat, 05-Sep-2026");
  assert.equal(formatSGTDate(""), "");
  assert.equal(formatSGTDate(undefined), "");
});
test("messages", () => {
  const dates = ["2026-11-03", "2026-11-10", "2026-11-17", "2026-11-24"];
  assert.match(buildPaymentNoticeMessage({ studentName: "Avani", lessonDates: dates, amountDue: 600 }), /\(03-Nov-2026, 10-Nov-2026, 17-Nov-2026, 24-Nov-2026\)/);
  assert.match(buildPaidReceiptMessage({ studentName: "Avani", lessonDates: dates, amountDue: 600 }), /Lessons: 03-Nov-2026, /);
  assert.match(buildPaymentRequestMessage({ studentName: "Avani", lessonDates: dates, amountDue: 600, paymentMode: "custom_date", dueDateLabel: "30-Nov-2026" }), /due on 30-Nov-2026/);
  const period = buildCombinedPeriod([{ mode: "lessons", dates, periodStart: "2026-11-01", periodEnd: "2026-11-30" }]);
  assert.match(period, /4 lessons \(03-Nov-2026, 10-Nov-2026/);
  assert.match(buildCombinedPeriod([{ mode: "lessons", dates: [], periodStart: "2026-11-01", periodEnd: "2026-11-30" }]), /lessons up to 30-Nov-2026/);
  const msg = renderTemplate(DEFAULT_TEMPLATES.overdue, { greeting: "Hi", student: "Avani", period, amount: "$600.00", due_date: "30-Nov-2026", tutor: "Hanyong" });
  assert.match(msg, /outstanding since 30-Nov-2026/);
});
