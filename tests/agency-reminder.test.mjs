import test from "node:test";
import assert from "node:assert/strict";
import { AGENCY_TEMPLATES, DEFAULT_TEMPLATES, STAGES, renderTemplate } from "../src/lib/reminders.js";

const v = { greeting: "Hi Mrs Tan", student: "Avani", period: "3 lessons", amount: "$900.00", due_date: "30 Nov", tutor: "Hanyong", payee: "Lumina", paynow: "", link: "" };
test("agency reminder asks the parent to pay Lumina, with no PayNow or payment link", () => {
  for (const s of STAGES) {
    const t = renderTemplate(AGENCY_TEMPLATES[s], v);
    assert.match(t, /Lumina/);
    assert.doesNotMatch(t, /PayNow|chopeandpay|Details:/i);
    assert.doesNotMatch(t, /\{\w+\}/);
  }
});
test("normal reminders still have PayNow", () => {
  assert.match(renderTemplate(DEFAULT_TEMPLATES.first, { ...v, paynow: "91234567", link: "https://x" }), /PayNow: 91234567/);
});

import { buildAgencyPaymentBlock, reminderMonths } from "../src/lib/reminders.js";
const lumina = { payment_company: "Lumina Impact Pte Ltd", payment_uen: "202514215G" };
test("payment block: company, UEN and 'Student Month Year' reference", () => {
  const block = buildAgencyPaymentBlock({ payee: lumina, studentName: "Avani", notices: [{ dates: ["2026-11-07", "2026-11-11"] }] });
  assert.equal(block, "Please pay to:\nCompany name: Lumina Impact Pte Ltd\nUEN: 202514215G\nReference: Avani November 2026");
  const msg = renderTemplate(AGENCY_TEMPLATES.first, { ...v, payment: block });
  assert.match(msg, /Reference: Avani November 2026/);
  assert.doesNotMatch(msg, /PayNow/i);
});
test("several months are listed; falls back to period start", () => {
  assert.deepEqual(reminderMonths([{ dates: ["2026-11-25"] }, { dates: ["2026-12-02"] }]), ["November 2026", "December 2026"]);
  assert.deepEqual(reminderMonths([{ dates: [], period_start: "2026-10-01" }]), ["October 2026"]);
});
test("payee without details: no block, the line is dropped", () => {
  assert.equal(buildAgencyPaymentBlock({ payee: {}, studentName: "A", notices: [] }), "");
  const msg = renderTemplate(AGENCY_TEMPLATES.first, { ...v, payment: "" });
  assert.doesNotMatch(msg, /Please pay to|Reference/);
  assert.match(msg, /payment to Lumina directly/);
});
