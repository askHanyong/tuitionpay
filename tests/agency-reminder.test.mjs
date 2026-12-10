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
