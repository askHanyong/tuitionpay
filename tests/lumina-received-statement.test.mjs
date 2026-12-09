// Phase 2 of docs/specs/lumina-cash-statement.md: the money-received statement.
// Run: npm test
import test from "node:test";
import assert from "node:assert/strict";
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

// ── The November 2026 fixture (spec "November 2026 check figures") ────────────
function november() {
  seq = 0;
  const students = [
    student("allegra", "Allegra"), student("ben", "Ben"), student("cara", "Cara"), student("dina", "Dina"),
    student("samuel", "Samuel"), student("avani", "Avani"),
    student("vannrezo", "Vannrezo", { fee_collected_by: "me" }),
    student("chen", "Chen Junqi", { fee_collected_by: "me", direct_payer: "SSEC" }),
    student("avish", "Avish"),
    student("alice", "Alice", { placement_fee_amount: 300, placement_fee_start: "2026-11-01", placement_fee_agency: "Mindflex" }),
    student("alyssa", "Alyssa", { placement_fee_amount: 260, placement_fee_start: "2026-11-01", placement_fee_agency: "Mindflex" }),
    student("charlotte", "Charlotte", { placement_fee_amount: 450, placement_fee_start: "2026-11-01", placement_fee_agency: "Mindflex" }),
    student("liam", "Liam", { placement_fee_amount: 450, placement_fee_start: "2026-11-01", placement_fee_agency: "Mindflex" }),
  ];
  const lessons = [];
  const cycles = [];
  const add = (cycle, ...ls) => { if (cycle) cycles.push(cycle); lessons.push(...ls); };
  // A: paid to Lumina in November = 4,045
  add(paid("cAllegra", "2026-11-25T04:00:00Z"),            // $1,200 close-off notice, 24 Nov lesson attached
    ...["2026-11-03", "2026-11-10", "2026-11-17", "2026-11-24"].map((d) => lesson("allegra", d, 300, "cAllegra")));
  add(paid("cBen", "2026-11-20T04:00:00Z"), lesson("ben", "2026-11-05", 550, "cBen"), lesson("ben", "2026-11-12", 550, "cBen")); // 1,100
  add(paid("cCara", "2026-11-15T04:00:00Z"), lesson("cara", "2026-11-04", 400, "cCara"), lesson("cara", "2026-11-11", 400, "cCara")); // 800
  add(paid("cDina", "2026-11-28T04:00:00Z"), lesson("dina", "2026-11-06", 315, "cDina"), lesson("dina", "2026-11-13", 315, "cDina"), lesson("dina", "2026-11-20", 315, "cDina")); // 945
  // Before 1 Nov (claimed under October's old basis), paid 2 Nov: never appear
  add(paid("cOld1", "2026-11-02T04:00:00Z"), lesson("allegra", "2026-10-27", 600, "cOld1"));
  add(paid("cOld2", "2026-11-02T04:00:00Z"), lesson("avish", "2026-10-28", 300, "cOld2"));
  add(paid("cOld3", "2026-11-02T04:00:00Z"), lesson("chen", "2026-10-29", 780, "cOld3"));
  // B: paid directly to Hanyong in November = 960 (Vannrezo)
  add(paid("cVann", "2026-11-18T04:00:00Z"), lesson("vannrezo", "2026-11-07", 480, "cVann"), lesson("vannrezo", "2026-11-14", 480, "cVann"));
  // Taught in November but not counted: unpaid / paid 3 Dec
  add({ id: "cAv1", status: "pending" }, lesson("avani", "2026-11-07", 300, "cAv1"));
  add({ id: "cAv2", status: "pending" }, lesson("avani", "2026-11-11", 450, "cAv2"));
  add(paid("cSam", "2026-12-03T04:00:00Z"), ...["2026-11-05", "2026-11-12", "2026-11-19", "2026-11-25"].map((d) => lesson("samuel", d, 195, "cSam"))); // 780
  add({ id: "cChen", status: "pending" }, lesson("chen", "2026-11-02", 390, "cChen"), lesson("chen", "2026-11-23", 390, "cChen"));
  // C: placement fees. Each lesson is fully placement money except Liam's 16 Nov lesson ($225 = $150 + $75)
  add({ id: "cAlice", status: "pending" }, lesson("alice", "2026-11-03", 150, "cAlice"), lesson("alice", "2026-11-10", 150, "cAlice"));
  add({ id: "cAlyssa", status: "pending" }, lesson("alyssa", "2026-11-04", 130, "cAlyssa"), lesson("alyssa", "2026-11-11", 130, "cAlyssa"));
  add({ id: "cChar", status: "pending" }, lesson("charlotte", "2026-11-05", 150, "cChar"), lesson("charlotte", "2026-11-12", 150, "cChar"), lesson("charlotte", "2026-11-19", 150, "cChar"));
  add({ id: "cLiam", status: "pending" }, lesson("liam", "2026-11-02", 150, "cLiam"), lesson("liam", "2026-11-09", 150, "cLiam"), lesson("liam", "2026-11-16", 225, "cLiam"));
  return { students, lessons, cycles };
}

test("November 2026 reproduces the check figures: A $4,045, B $960, C $1,460, total $3,336", () => {
  const { students, lessons, cycles } = november();
  const s = buildReceivedStatement({ payee: LUMINA, students, lessons, cycles, range: NOV });
  console.log("\n  Fees paid to Lumina      ", s.feesPaidToPayee, "-> Lumina owes", s.payeeOwesMe);
  console.log("  Paid directly to Hanyong ", s.feesPaidDirect, "-> you owe Lumina", s.iOwePayee);
  console.log("  Placement fees           ", s.placementBase, "-> reimbursement", s.placementReimbursement,
    "(" + s.placementStudents.map((p) => `${p.student} $${p.base}`).join(", ") + ")");
  console.log("  TOTAL Lumina to reimburse", s.net);
  console.log("  Carry forward: unpaid", s.carryForward.unpaid.map((c) => `${c.student} ${c.date.slice(5)} $${c.amount}`).join(", "));
  console.log("                 paid later", s.carryForward.paidLater.map((c) => `${c.student} ${c.date.slice(5)} $${c.amount} (paid ${c.paidOn})`).join("; "));
  assert.equal(s.feesPaidToPayee, 4045);
  assert.equal(s.payeeOwesMe, 3236);
  assert.equal(s.feesPaidDirect, 960);
  assert.equal(s.iOwePayee, 192);
  assert.equal(s.placementBase, 1460);
  assert.equal(s.placementReimbursement, 292);
  assert.equal(s.net, 3336);
  assert.deepEqual(
    s.placementStudents.map((p) => [p.student, p.base]),
    [["Alice", 300], ["Alyssa", 260], ["Charlotte", 450], ["Liam", 450]],
  );
});

test("November: nothing from before 1 Nov appears, even though it was paid in November", () => {
  const { students, lessons, cycles } = november();
  const s = buildReceivedStatement({ payee: LUMINA, students, lessons, cycles, range: NOV });
  const dates = s.blocks.flatMap((b) => b.rows.map((r) => r.date));
  assert.ok(dates.every((d) => d >= "2026-11-01"));
  assert.ok(!s.blocks.some((b) => b.student.id === "avish"), "Avish (Oct lesson paid 2 Nov) has no block");
});

test("November carry-forward list matches the spec (Avani, Samuel paid 3 Dec, Chen Junqi), shown not counted", () => {
  const { students, lessons, cycles } = november();
  const s = buildReceivedStatement({ payee: LUMINA, students, lessons, cycles, range: NOV });
  const unpaid = s.carryForward.unpaid.map((c) => `${c.student} ${c.date.slice(5)} ${c.amount}`);
  assert.ok(unpaid.includes("Avani 11-07 300") && unpaid.includes("Avani 11-11 450"));
  assert.ok(unpaid.includes("Chen Junqi 11-02 390") && unpaid.includes("Chen Junqi 11-23 390"));
  assert.ok(unpaid.includes("Liam 11-16 75"), "Liam's $75 Lumina part is unpaid, placement part still counted");
  assert.equal(s.carryForward.paidLater.length, 4);
  assert.equal(s.carryForward.paidLaterTotal, 780);
  assert.ok(s.carryForward.paidLater.every((c) => c.student === "Samuel" && c.paidOn === "2026-12-03"));
  const tags = s.blocks.find((b) => b.student.id === "samuel").rows.map((r) => r.tag);
  assert.ok(tags.every((t) => t === "Paid 3 Dec — next statement"));
  assert.equal(s.blocks.find((b) => b.student.id === "avani").rows[0].tag, "Not paid — carries forward");
});

test("Mark as sent lines: one per (lesson, kind), signed, and they add up to the total", () => {
  const { students, lessons, cycles } = november();
  const s = buildReceivedStatement({ payee: LUMINA, students, lessons, cycles, range: NOV });
  const keys = s.lines.map((l) => `${l.lesson_id}|${l.kind}`);
  assert.equal(new Set(keys).size, keys.length, "no lesson claimed twice for the same kind");
  const sum = Math.round(s.lines.reduce((t, l) => t + l.amount * 100, 0));
  assert.equal(sum, 333600);
  assert.ok(s.lines.filter((l) => l.kind === "tutor_collected").every((l) => l.amount < 0));
  const liam16 = lessons.find((l) => l.student_id === "liam" && l.lesson_date === "2026-11-16");
  const liamKinds = s.lines.filter((l) => l.lesson_id === liam16.id);
  assert.deepEqual(liamKinds.map((l) => [l.kind, l.base_amount, l.amount]), [["placement", 150, 30]]);
});

test("December starts with Samuel's $780 (paid 3 Dec) and never re-claims what November claimed", () => {
  const { students, lessons, cycles } = november();
  const nov = buildReceivedStatement({ payee: LUMINA, students, lessons, cycles, range: NOV });
  const claimedLines = nov.lines.map((l) => ({ ...l, statement_id: "stmt-nov" }));
  const dec = buildReceivedStatement({ payee: LUMINA, students, lessons, cycles, range: DEC, claimedLines });
  assert.equal(dec.feesPaidToPayee, 780, "only Samuel is new");
  assert.equal(dec.payeeOwesMe, 624);
  assert.equal(dec.feesPaidDirect, 0);
  assert.equal(dec.placementBase, 0, "placement already claimed in November");
  assert.equal(dec.net, 624);
  const decKeys = new Set(dec.lines.map((l) => `${l.lesson_id}|${l.kind}`));
  for (const l of claimedLines) assert.ok(!decKeys.has(`${l.lesson_id}|${l.kind}`));
  assert.ok(!dec.blocks.some((b) => b.student.id === "allegra"), "Allegra's 24 Nov lesson is already claimed");
});

test("Reading a sent statement again (currentStatementId) gives the same figures", () => {
  const { students, lessons, cycles } = november();
  const nov = buildReceivedStatement({ payee: LUMINA, students, lessons, cycles, range: NOV });
  const claimedLines = nov.lines.map((l) => ({ ...l, statement_id: "stmt-nov" }));
  const again = buildReceivedStatement({ payee: LUMINA, students, lessons, cycles, range: NOV, claimedLines, currentStatementId: "stmt-nov" });
  assert.equal(again.net, 3336);
});

test("Liam's $75 Lumina part is counted when it is paid, in a later statement", () => {
  const { students, lessons, cycles } = november();
  const nov = buildReceivedStatement({ payee: LUMINA, students, lessons, cycles, range: NOV });
  const claimedLines = nov.lines.map((l) => ({ ...l, statement_id: "stmt-nov" }));
  cycles.find((c) => c.id === "cLiam").status = "paid";
  cycles.find((c) => c.id === "cLiam").paid_at = "2026-12-10T04:00:00Z";
  const dec = buildReceivedStatement({ payee: LUMINA, students, lessons, cycles, range: DEC, claimedLines });
  assert.equal(dec.feesPaidToPayee, 780 + 75);
  assert.equal(dec.placementBase, 0);
});

test("Singapore time: paid 1 Dec 01:00 SGT (30 Nov 17:00Z) is a December payment; 30 Nov 23:59 SGT is November", () => {
  seq = 0;
  const students = [student("a", "A"), student("b", "B")];
  const lessons = [lesson("a", "2026-11-10", 100, "ca"), lesson("b", "2026-11-10", 100, "cb")];
  const cycles = [paid("ca", "2026-11-30T17:00:00Z"), paid("cb", "2026-11-30T15:59:00Z")];
  const nov = buildReceivedStatement({ payee: LUMINA, students, lessons, cycles, range: NOV });
  assert.equal(nov.feesPaidToPayee, 100);
  assert.deepEqual(nov.blocks.find((b) => b.student.id === "a").rows[0].tag, "Paid 1 Dec — next statement");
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

test("Placement is only counted when the payee shares placement fees", () => {
  const { students, lessons, cycles } = november();
  const s = buildReceivedStatement({ payee: { ...LUMINA, shares_placement_fee: false }, students, lessons, cycles, range: NOV });
  assert.equal(s.placementReimbursement, 0);
  assert.equal(s.net, 3236 - 192);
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
