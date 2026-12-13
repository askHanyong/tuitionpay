// Phase 2 of docs/specs/lumina-cash-statement.md: the money-received statement.
// Run: npm test
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildReceivedStatement } from "../src/lib/statement.js";

const LUMINA = { share_percent: 80, received_basis_start: "2026-11-01", shares_placement_fee: true };
const NOV = { start: "2026-11-01", end: "2026-12-01" };
const DEC = { start: "2026-12-01", end: "2027-01-01" };

let seq = 0;
const student = (id, name, o = {}) => ({ id, name, hourly_rate: 300, fee_collected_by: "payee", ...o });
// A lesson worth `amount` dollars (one hour at that rate).
const lesson = (studentId, date, amount, cycleId = null, o = {}) => ({
  id: `l${++seq}`, student_id: studentId, lesson_date: date, lesson_time: "10:00:00",
  is_completed: true, duration_minutes: 60, rate: amount, rate_type: "hourly", payment_cycle_id: cycleId, ...o,
});
const paid = (id, at) => ({ id, status: "paid", paid_at: at });

// ── Real Lumina data, exported from the database on 9 Dec 2026 ───────────────
// Placement fees are worked out from the students' placement_fee_* fields, exactly
// as the app does (nothing in the fixture says which part of a lesson was placement).
const FIXTURE = JSON.parse(
  fs.readFileSync(new URL("./fixtures/lumina_real_fixture_2026-12-09.json", import.meta.url), "utf8"),
);
const real = () => ({
  payee: FIXTURE.payee,
  students: FIXTURE.students,
  lessons: FIXTURE.lessons,
  cycles: FIXTURE.payment_cycles,
});
const novemberStatement = (extra = {}) => buildReceivedStatement({ ...real(), range: NOV, ...extra });
const carryLine = (c) => `${c.student} ${c.date.slice(5)} ${c.amount}`;

test("REAL DATA, November 2026: A $4,045, B $960, C $1,460, total $3,336", () => {
  const s = novemberStatement();
  console.log("\n  Fees paid to Lumina      ", s.feesPaidToPayee, "-> Lumina owes", s.payeeOwesMe);
  console.log("  Paid directly to Hanyong ", s.feesPaidDirect, "-> you owe Lumina", s.iOwePayee);
  console.log("  Placement fees           ", s.placementBase, "-> reimbursement", s.placementReimbursement,
    "(" + s.placementStudents.map((p) => `${p.student} $${p.base}`).join(", ") + ")");
  console.log("  TOTAL Lumina to reimburse", s.net);
  console.log("  Carry forward, unpaid:   ", s.carryForward.unpaid.map(carryLine).join("; "));
  console.log("  Carry forward, paid later:", s.carryForward.paidLater.map((c) => `${carryLine(c)} (paid ${c.paidOn})`).join("; "));
  assert.equal(s.feesPaidToPayee, 4045);
  assert.equal(s.payeeOwesMe, 3236);
  assert.equal(s.feesPaidDirect, 960);
  assert.equal(s.iOwePayee, 192);
  assert.equal(s.placementBase, 1460);
  assert.equal(s.placementReimbursement, 292);
  assert.equal(s.net, 3336);
  assert.deepEqual(
    s.placementStudents.map((p) => [p.student, p.base, p.amount]),
    [["Alice Zhao Jiaqi", 300, 60], ["Alyssa Ng (SOTA)", 260, 52], ["Charlotte Lee", 450, 90], ["Liam Goh", 450, 90]],
  );
});

test("REAL DATA, November carry-forward: exactly Avani, Chen Junqi (unpaid) and Samuel (paid 3 Dec)", () => {
  const s = novemberStatement();
  assert.deepEqual(s.carryForward.unpaid.map(carryLine), [
    "Avani 11-07 300", "Avani 11-11 450", "Chen Junqi (SSEC) 11-02 195", "Chen Junqi (SSEC) 11-23 195",
  ]);
  assert.deepEqual(
    s.carryForward.paidLater.map((c) => `${c.student} ${c.date.slice(5)} ${c.amount} ${c.paidOn}`),
    ["Samuel 11-05 195 2026-12-03", "Samuel 11-12 195 2026-12-03", "Samuel 11-19 195 2026-12-03", "Samuel 11-25 195 2026-12-03"],
  );
  assert.deepEqual(s.carryForward.writtenOff, []);
  assert.equal(s.carryForward.unpaidTotal, 1140);
  assert.equal(s.carryForward.paidLaterTotal, 780);
  const tags = s.blocks.find((b) => b.student.name === "Samuel").rows.map((r) => r.tag);
  assert.ok(tags.every((t) => t === "Paid 03-Dec-2026 — next statement"));
  assert.equal(s.blocks.find((b) => b.student.name === "Avani").rows.at(-1).tag, "Not paid — carries forward");
});

test("REAL DATA: Liam's 16 Nov $75 was paid 25 Nov, so it is counted in November and is NOT carried forward", () => {
  const s = novemberStatement();
  assert.ok(!s.carryForward.unpaid.some((c) => c.student === "Liam Goh"));
  assert.ok(!s.carryForward.paidLater.some((c) => c.student === "Liam Goh"));
  const liam = s.blocks.find((b) => b.student.name === "Liam Goh");
  const r16 = liam.rows.find((r) => r.date === "2026-11-16");
  assert.deepEqual([r16.amount, r16.placementFee, r16.counted, r16.status, r16.placementCounted], [225, 150, 75, "counted", true]);
  const lessonId = r16.id;
  assert.deepEqual(
    s.lines.filter((l) => l.lesson_id === lessonId).map((l) => [l.kind, l.base_amount, l.amount]),
    [["payee_collected", 75, 60], ["placement", 150, 30]].sort(),
  );
});

test("REAL DATA: nothing taught before 1 Nov appears, even though some was paid in November", () => {
  const s = novemberStatement();
  const dates = s.blocks.flatMap((b) => b.rows.map((r) => r.date));
  assert.ok(dates.length > 0 && dates.every((d) => d >= "2026-11-01" && d < "2026-12-01"));
  const oldPaidInNov = FIXTURE.lessons.filter((l) => l.lesson_date < "2026-11-01").length;
  assert.ok(oldPaidInNov > 0, "the fixture does contain earlier lessons, and they are all left out");
});

test("REAL DATA: Mark as sent lines are one per (lesson, kind), signed, and add up to $3,336", () => {
  const s = novemberStatement();
  const keys = s.lines.map((l) => `${l.lesson_id}|${l.kind}`);
  assert.equal(new Set(keys).size, keys.length, "no lesson claimed twice for the same kind");
  assert.equal(Math.round(s.lines.reduce((t, l) => t + l.amount * 100, 0)), 333600);
  assert.ok(s.lines.filter((l) => l.kind === "tutor_collected").every((l) => l.amount < 0));
  assert.equal(s.lines.filter((l) => l.kind === "placement").length, 7);
});

test("REAL DATA: December starts with Samuel's $780 (paid 3 Dec), keeps the unpaid carry-forward, never re-claims November", () => {
  const nov = novemberStatement();
  const claimedLines = nov.lines.map((l) => ({ ...l, statement_id: "stmt-nov" }));
  const dec = buildReceivedStatement({ ...real(), range: DEC, claimedLines });
  assert.equal(dec.feesPaidToPayee, 780);
  assert.equal(dec.payeeOwesMe, 624);
  assert.equal(dec.feesPaidDirect, 0);
  assert.equal(dec.placementBase, 0, "placement already claimed in November");
  assert.equal(dec.net, 624);
  const decKeys = new Set(dec.lines.map((l) => `${l.lesson_id}|${l.kind}`));
  for (const l of claimedLines) assert.ok(!decKeys.has(`${l.lesson_id}|${l.kind}`));
  assert.ok(!dec.blocks.some((b) => b.student.name.startsWith("Allegra")), "Allegra's 24 Nov lesson is already claimed");
  // November's unpaid lessons carry forward by themselves; December's own unpaid lessons are listed too.
  const unpaid = dec.carryForward.unpaid.map(carryLine);
  for (const l of ["Avani 11-07 300", "Avani 11-11 450", "Chen Junqi (SSEC) 11-02 195", "Chen Junqi (SSEC) 11-23 195"]) {
    assert.ok(unpaid.includes(l), `${l} still carries forward`);
  }
  assert.ok(dec.carryForward.unpaid.filter((c) => c.date < "2026-12-01").length === 4);
});

test("REAL DATA: reading the sent November statement again (currentStatementId) gives the same figures", () => {
  const nov = novemberStatement();
  const claimedLines = nov.lines.map((l) => ({ ...l, statement_id: "stmt-nov" }));
  const again = novemberStatement({ claimedLines, currentStatementId: "stmt-nov" });
  assert.equal(again.net, 3336);
  assert.equal(again.lines.length, nov.lines.length);
});

test("REAL DATA: placement is only counted when the payee shares placement fees", () => {
  const s = novemberStatement({ payee: { ...FIXTURE.payee, shares_placement_fee: false } });
  assert.equal(s.placementReimbursement, 0);
  assert.equal(s.net, 3236 - 192);
});

test("Singapore time: paid 1 Dec 01:00 SGT (30 Nov 17:00Z) is a December payment; 30 Nov 23:59 SGT is November", () => {
  seq = 0;
  const students = [student("a", "A"), student("b", "B")];
  const lessons = [lesson("a", "2026-11-10", 100, "ca"), lesson("b", "2026-11-10", 100, "cb")];
  const cycles = [paid("ca", "2026-11-30T17:00:00Z"), paid("cb", "2026-11-30T15:59:00Z")];
  const nov = buildReceivedStatement({ payee: LUMINA, students, lessons, cycles, range: NOV });
  assert.equal(nov.feesPaidToPayee, 100);
  assert.deepEqual(nov.blocks.find((b) => b.student.id === "a").rows[0].tag, "Paid 01-Dec-2026 — next statement");
});

test("A payment marked after its statement went out is picked up next time (paid date <= end of month)", () => {
  seq = 0;
  const students = [student("a", "A")];
  const lessons = [lesson("a", "2026-11-10", 200, "ca")];
  const late = [paid("ca", "2026-12-04T04:00:00Z")]; // received/marked in December
  assert.equal(buildReceivedStatement({ payee: LUMINA, students, lessons, cycles: late, range: NOV }).feesPaidToPayee, 0);
  assert.equal(buildReceivedStatement({ payee: LUMINA, students, lessons, cycles: late, range: DEC }).feesPaidToPayee, 200);
});

test("Written-off lessons are shown, not counted", () => {
  seq = 0;
  const students = [student("a", "A")];
  const lessons = [lesson("a", "2026-11-10", 200, "ca")];
  const s = buildReceivedStatement({ payee: LUMINA, students, lessons, cycles: [{ id: "ca", status: "waived", waived_at: "2026-11-20T04:00:00Z" }], range: NOV });
  assert.equal(s.feesPaidToPayee, 0);
  assert.equal(s.carryForward.writtenOffTotal, 200);
  assert.equal(s.blocks[0].rows[0].tag, "Written off");
});

test("Manual items are added to the total; practice students are skipped; rounding foots to the cent", () => {
  seq = 0;
  const students = [student("a", "A"), student("p", "Practice", { is_practice: true })];
  const lessons = [lesson("a", "2026-11-10", 33.33, "ca"), lesson("a", "2026-11-17", 33.33, "ca"), lesson("p", "2026-11-10", 999, "cp")];
  const cycles = [paid("ca", "2026-11-20T04:00:00Z"), paid("cp", "2026-11-20T04:00:00Z")];
  const s = buildReceivedStatement({ payee: LUMINA, students, lessons, cycles, items: [{ description: "Extra", amount: 10 }], range: NOV });
  assert.equal(s.feesPaidToPayee, 66.66);
  assert.equal(s.payeeOwesMe, 53.32); // 26.66 + 26.66 (each line 80% of 33.33, rounded)
  assert.equal(s.net, 63.32);
  assert.ok(!s.blocks.some((b) => b.student.id === "p"));
  assert.equal(Math.round(s.lines.reduce((t, l) => t + l.amount * 100, 0)) + 1000, 6332);
});

test("REAL DATA: a SENT statement stays frozen (frozenLines): later payments and edits do not change it", () => {
  const nov = novemberStatement();
  const frozenLines = nov.lines; // what Mark as sent stored
  const r = real();
  // After sending: Avani's 7 Nov notice is marked paid (on 30 Nov, before month end) and a rate is edited.
  const av = r.cycles.find((c) => c.id === r.lessons.find((l) => l.lesson_date === "2026-11-07" && l.student_id === r.students.find((s) => s.name === "Avani").id).payment_cycle_id);
  av.status = "paid"; av.paid_at = "2026-11-30T04:00:00Z";
  r.lessons.find((l) => l.lesson_date === "2026-11-03" && l.student_id === r.students.find((s) => s.name.startsWith("Allegra")).id).rate = 999;
  const live = buildReceivedStatement({ ...r, range: NOV });
  // Allegra's 3 Nov lesson is 2 hours: $300 -> $1,998 (+1,698), and Avani's paid lesson adds $300.
  assert.equal(live.feesPaidToPayee, 4045 + 1698 + 300, "unfrozen figures would move");
  const frozen = buildReceivedStatement({ ...r, range: NOV, frozenLines, currentStatementId: "stmt-nov" });
  assert.equal(frozen.net, 3336);
  assert.equal(frozen.feesPaidToPayee, 4045);
  assert.equal(frozen.lines.length, nov.lines.length);
  const avani = frozen.blocks.find((b) => b.student.name === "Avani").rows.find((x) => x.date === "2026-11-07");
  assert.equal(avani.tag, "Paid 30-Nov-2026 — next statement", "newly paid lesson is shown, not counted");
});
