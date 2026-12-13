// Monthly agency ("payee") statement maths.
// A lesson counts in the month it was TAUGHT. share_percent is the tutor's
// share of the fee. If the agency collected the fee, the agency owes the tutor
// that share. If the tutor collected it, the tutor owes the agency the rest.

import { lessonAmount } from "./paymentMode";
import { formatDMY } from "./displayDate";
import { lessonOrder } from "./collectedBreakdown";

// "SSEC" -> "Paid directly by SSEC"; text that already starts with "Paid" is kept as typed.
export const directPayerLabel = (payer) =>
  /^paid\b/i.test(payer) ? payer : `Paid directly by ${payer}`;

// Received-basis header for a student the tutor collects from: the saved text, as typed.
export const receivedDirectLabel = (payer) => (payer && payer.trim()) || "Paid to Hanyong by Parent";

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

export function monthRange(monthStr) {
  // monthStr is "YYYY-MM"
  const [y, m] = monthStr.split("-").map(Number);
  const start = `${y}-${String(m).padStart(2, "0")}-01`;
  const next = new Date(Date.UTC(y, m, 1));
  const end = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}-01`;
  return { start, end };
}

export function monthLabelFromStr(monthStr) {
  const [y, m] = monthStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-SG", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function currentMonthStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

// students: this payee's students. lessons: completed lessons up to the end
// of the statement month (earlier ones are needed to know how much of a
// one-off placement fee has already been used). range: { start, end } of the
// statement month, end exclusive.
export function buildStatement({
  payee,
  students,
  lessons,
  items = [],
  range,
  paidLessonIds = null,
  writtenOffLessonIds = null,
}) {
  const sharePct = Number(payee.share_percent);
  const inMonth = (d) => !range || (d >= range.start && d < range.end);

  const blocks = students
    .map((student) => {
      const sorted = lessons
        .filter((l) => l.student_id === student.id)
        .sort((a, b) =>
          `${a.lesson_date} ${a.lesson_time ?? ""} ${a.id}`.localeCompare(
            `${b.lesson_date} ${b.lesson_time ?? ""} ${b.id}`,
          ),
        );

      // One-off placement fee: comes off the earliest lessons (on/after the
      // start date, if set) until the total is used up.
      let feeLeft = Number(student.placement_fee_amount) || 0;
      const feeStart = student.placement_fee_start || null;

      const allRows = sorted.map((l) => {
        const perSession = l.rate_type === "per_session";
        const amount = round2(lessonAmount(l, student));
        // A written-off (waived) notice is settled, not owed: it is neither
        // paid nor unpaid.
        const writtenOff = writtenOffLessonIds ? writtenOffLessonIds.has(l.id) : false;
        let placementFee = 0;
        if (feeLeft > 0 && (!feeStart || l.lesson_date >= feeStart)) {
          placementFee = round2(Math.min(feeLeft, amount));
          feeLeft = round2(feeLeft - placementFee);
        }
        return {
          id: l.id,
          date: l.lesson_date,
          subject: l.subject || student.subject || "",
          hours: perSession ? null : (l.duration_minutes ?? 0) / 60,
          rate: l.rate ?? student.hourly_rate ?? 0,
          perSession,
          amount,
          placementFee,
          counted: round2(amount - placementFee),
          // true/false once we know the student's payment status, else null
          paid: writtenOff ? null : paidLessonIds ? paidLessonIds.has(l.id) : null,
          writtenOff,
        };
      });

      const rows = allRows.filter((r) => inMonth(r.date));
      const sum = (key) => round2(rows.reduce((t, r) => t + (r[key] ?? 0), 0));
      return {
        student,
        collectedBy: student.fee_collected_by === "me" ? "me" : "payee",
        directPayer: (student.direct_payer ?? "").trim(),
        placementAgency: student.placement_fee_agency || "referral agency",
        rows,
        total: sum("amount"),
        placementTotal: sum("placementFee"),
        countedTotal: sum("counted"),
        unpaidTotal: round2(rows.filter((r) => r.paid === false).reduce((t, r) => t + r.counted, 0)),
        paidCount: rows.filter((r) => r.paid === true).length,
        paidTotal: round2(rows.filter((r) => r.paid === true).reduce((t, r) => t + r.counted, 0)),
        writtenOffCount: rows.filter((r) => r.writtenOff).length,
        writtenOffTotal: round2(rows.filter((r) => r.writtenOff).reduce((t, r) => t + r.counted, 0)),
        hours: sum("hours"),
      };
    })
    .filter((b) => b.rows.length > 0)
    .sort((a, b) => a.student.name.localeCompare(b.student.name));

  const feesCollectedByAgency = round2(
    blocks.filter((b) => b.collectedBy === "payee").reduce((s, b) => s + b.countedTotal, 0),
  );
  const feesCollectedByMe = round2(
    blocks.filter((b) => b.collectedBy === "me").reduce((s, b) => s + b.countedTotal, 0),
  );
  // Directly-collected fees grouped by who paid the tutor (SSEC, Edulab, ...).
  const groupMap = new Map();
  for (const b of blocks.filter((x) => x.collectedBy === "me")) {
    const key = b.directPayer || "Direct";
    const g = groupMap.get(key) ?? { payer: key, total: 0, students: [], studentIds: [] };
    g.total = round2(g.total + b.countedTotal);
    g.students.push(b.student.name);
    g.studentIds.push(b.student.id);
    groupMap.set(key, g);
  }
  const directGroups = [...groupMap.values()].sort((a, b) =>
    a.payer === "Direct" ? 1 : b.payer === "Direct" ? -1 : a.payer.localeCompare(b.payer),
  );

  const agencyOwesMe = round2((feesCollectedByAgency * sharePct) / 100);
  const iOweAgency = round2((feesCollectedByMe * (100 - sharePct)) / 100);

  const itemsTotal = round2(items.reduce((sum, i) => sum + Number(i.amount), 0));
  const placementTotal = round2(blocks.reduce((s, b) => s + b.placementTotal, 0));

  return {
    sharePct,
    items,
    itemsTotal,
    blocks,
    unpaidByStudents: round2(blocks.reduce((t, b) => t + b.unpaidTotal, 0)),
    // paid + written off + unpaid add up to countedTotal when every lesson's
    // payment status is known.
    paidByStudents: round2(blocks.reduce((t, b) => t + b.paidTotal, 0)),
    writtenOffByStudents: round2(blocks.reduce((t, b) => t + b.writtenOffTotal, 0)),
    countedTotal: round2(blocks.reduce((t, b) => t + b.countedTotal, 0)),
    placementTotal,
    hasPlacement: placementTotal > 0,
    feesCollectedByAgency,
    feesCollectedByMe,
    directGroups,
    agencyOwesMe,
    iOweAgency,
    net: round2(agencyOwesMe - iOweAgency + itemsTotal),
    totalHours: round2(blocks.reduce((s, b) => s + b.hours, 0)),
  };
}

// ── Money-received basis (docs/specs/lumina-cash-statement.md, Phase 2) ───────
// For a payee with statement_basis = 'received'. A lesson counts once its notice
// is PAID (not when it is taught); placement fees count in the month the lesson
// is taught. All maths in whole cents; every line is signed so the lines add up
// to the statement total exactly.
//
//   A  paid to the payee   (fee_collected_by 'payee'): kind payee_collected, line +share%
//   B  paid to the tutor   (fee_collected_by 'me'):    kind tutor_collected, line -(100-share)%
//   C  placement fee part  (payee.shares_placement_fee): kind placement,     line +(100-share)%
//
// Singapore time throughout: a payment's day is its SGT calendar day. "Paid by the
// end of the month" means paid day < range.end, so a payment marked after its
// statement went out is picked up by the next statement.
const SGT_OFFSET_MS = 8 * 60 * 60 * 1000;
const pad2 = (n) => String(n).padStart(2, "0");
const sgtDay = (ts) => {
  const d = new Date(new Date(ts).getTime() + SGT_OFFSET_MS);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
};
const toC = (n) => Math.round((Number(n) + Number.EPSILON) * 100);
const fromC = (c) => c / 100;
const pctC = (cents, pct) => Math.round((cents * pct) / 100);

export const RECEIVED_KINDS = ["payee_collected", "tutor_collected", "placement"];

// payee:      { share_percent, received_basis_start, shares_placement_fee }
// students:   this payee's students (practice students are skipped)
// lessons:    ALL completed lessons of those students (earlier ones are needed to know how
//             much of a one-off placement fee was used up), with payment_cycle_id
// cycles:     payment_cycles { id, status, paid_at, waived_at }
// range:      { start, end } of the statement month, end exclusive
// claimedLines: payee_statement_lines rows { lesson_id, kind, statement_id } already on SENT
//             statements; those on currentStatementId are ignored (re-reading a sent statement)
// frozenLines: when the statement has been SENT, its stored payee_statement_lines
//             { lesson_id, kind, base_amount, amount }. Only those (lesson, kind) pairs are
//             counted, with the stored amounts, so later payments or edits cannot change a sent
//             statement. Anything else is shown with its status tag.
export function buildReceivedStatement({
  payee,
  students,
  lessons,
  cycles = [],
  items = [],
  range,
  claimedLines = [],
  currentStatementId = null,
  frozenLines = null,
}) {
  const sharePct = Number(payee.share_percent);
  const frozen = frozenLines ? new Map(frozenLines.map((l) => [`${l.lesson_id}|${l.kind}`, l])) : null;
  const basisStart = payee.received_basis_start || null;
  const sharesPlacement = Boolean(payee.shares_placement_fee);
  const claimed = new Set(
    claimedLines
      .filter((l) => !currentStatementId || l.statement_id !== currentStatementId)
      .map((l) => `${l.lesson_id}|${l.kind}`),
  );
  const cycleById = new Map(cycles.map((c) => [c.id, c]));

  const blocks = [];
  const lines = []; // { lesson_id, kind, base_amount, amount } for Mark as sent
  const carry = { unpaid: [], paidLater: [], writtenOff: [] };

  for (const student of students) {
    if (student.is_practice) continue;
    const kind = student.fee_collected_by === "me" ? "tutor_collected" : "payee_collected";
    const sorted = lessons
      .filter((l) => l.student_id === student.id && l.is_completed !== false)
      .sort(lessonOrder);

    // One-off placement fee comes off the earliest lessons (same rule as buildStatement).
    let feeLeft = toC(student.placement_fee_amount);
    const feeStart = student.placement_fee_start || null;

    const rows = [];
    for (const l of sorted) {
      const amountC = toC(lessonAmount(l, student));
      let placementC = 0;
      if (feeLeft > 0 && (!feeStart || l.lesson_date >= feeStart)) {
        placementC = Math.min(feeLeft, amountC);
        feeLeft -= placementC;
      }
      if (basisStart && l.lesson_date < basisStart) continue; // claimed under the old basis
      if (l.lesson_date >= range.end) continue; // taught after this statement month
      const countedC = amountC - placementC;
      const perSession = l.rate_type === "per_session";

      const cycle = l.payment_cycle_id ? cycleById.get(l.payment_cycle_id) : null;
      let status = "unpaid";
      let paidOn = null;
      if (cycle?.status === "waived") status = "written_off";
      else if (cycle?.status === "paid") {
        paidOn = cycle.paid_at ? sgtDay(cycle.paid_at) : null;
        status = paidOn && paidOn < range.end ? "paid" : "paid_later";
      }

      const row = {
        id: l.id,
        date: l.lesson_date,
        subject: l.subject || student.subject || "",
        hours: perSession ? null : (l.duration_minutes ?? 0) / 60,
        rate: l.rate ?? student.hourly_rate ?? 0,
        perSession,
        amount: fromC(amountC),
        placementFee: fromC(placementC),
        counted: fromC(countedC),
        status: "none",
        tag: null,
        paidOn,
        countedKind: null,
        placementCounted: false,
      };

      // A / B: the part that is not placement money, once paid.
      const key = `${l.id}|${kind}`;
      if (countedC > 0 && !claimed.has(key)) {
        if (frozen ? frozen.has(key) : status === "paid") {
          const f = frozen?.get(key);
          const amountLine = kind === "payee_collected" ? pctC(countedC, sharePct) : -pctC(countedC, 100 - sharePct);
          lines.push(
            f
              ? { lesson_id: l.id, kind, base_amount: Number(f.base_amount), amount: Number(f.amount) }
              : { lesson_id: l.id, kind, base_amount: fromC(countedC), amount: fromC(amountLine) },
          );
          row.status = "counted";
          row.countedKind = kind;
        } else if (status === "paid_later" || status === "paid") {
          row.status = "paid_later";
          row.tag = `Paid ${formatDMY(paidOn)} — next statement`;
          carry.paidLater.push({ student: student.name, studentId: student.id, date: l.lesson_date, amount: fromC(countedC), paidOn });
        } else if (status === "written_off") {
          row.status = "written_off";
          row.tag = "Written off";
          carry.writtenOff.push({ student: student.name, studentId: student.id, date: l.lesson_date, amount: fromC(countedC) });
        } else {
          row.status = "unpaid";
          row.tag = "Not paid — carries forward";
          carry.unpaid.push({ student: student.name, studentId: student.id, date: l.lesson_date, amount: fromC(countedC) });
        }
      }

      // C: the placement-fee part, counted in the month the lesson is taught.
      const placementKey = `${l.id}|placement`;
      const placementFrozen = frozen?.get(placementKey);
      if (frozen ? Boolean(placementFrozen) : sharesPlacement && placementC > 0 && !claimed.has(placementKey)) {
        lines.push(
          placementFrozen
            ? { lesson_id: l.id, kind: "placement", base_amount: Number(placementFrozen.base_amount), amount: Number(placementFrozen.amount) }
            : { lesson_id: l.id, kind: "placement", base_amount: fromC(placementC), amount: fromC(pctC(placementC, 100 - sharePct)) },
        );
        row.placementCounted = true;
        if (row.status === "none") row.status = "placement";
      }

      if (row.status !== "none") rows.push(row);
    }
    if (rows.length === 0) continue;
    blocks.push({
      student,
      collectedBy: kind === "tutor_collected" ? "me" : "payee",
      directPayer: (student.direct_payer ?? "").trim(),
      placementAgency: student.placement_fee_agency || "referral agency",
      rows,
    });
  }
  blocks.sort((a, b) => a.student.name.localeCompare(b.student.name));

  const byKind = (k) => lines.filter((l) => l.kind === k);
  const sumC = (arr, key) => arr.reduce((t, l) => t + toC(l[key]), 0);
  const A = byKind("payee_collected");
  const B = byKind("tutor_collected");
  const C = byKind("placement");

  const feesPaidToPayee = fromC(sumC(A, "base_amount"));
  const payeeOwesMe = fromC(sumC(A, "amount"));
  const feesPaidDirect = fromC(sumC(B, "base_amount"));
  const iOwePayee = fromC(-sumC(B, "amount"));
  const placementBase = fromC(sumC(C, "base_amount"));
  const placementReimbursement = fromC(sumC(C, "amount"));
  const itemsTotal = fromC(items.reduce((t, i) => t + toC(i.amount), 0));
  const net = fromC(sumC(A, "amount") + sumC(B, "amount") + sumC(C, "amount") + toC(itemsTotal));

  // Placement reimbursement listed per student ("Alice $300, Alyssa $260, ...").
  const lessonStudent = new Map();
  for (const b of blocks) for (const r of b.rows) lessonStudent.set(r.id, b.student);
  const placementMap = new Map();
  for (const l of C) {
    const st = lessonStudent.get(l.lesson_id);
    const e = placementMap.get(st.id) ?? { student: st.name, baseC: 0, amountC: 0 };
    e.baseC += toC(l.base_amount);
    e.amountC += toC(l.amount);
    placementMap.set(st.id, e);
  }
  const placementStudents = [...placementMap.values()]
    .map((e) => ({ student: e.student, base: fromC(e.baseC), amount: fromC(e.amountC) }))
    .sort((a, b) => a.student.localeCompare(b.student));

  // Directly-collected fees grouped by who paid the tutor, only for lessons counted now.
  const groupMap = new Map();
  for (const b of blocks.filter((x) => x.collectedBy === "me")) {
    const baseC = b.rows.filter((r) => r.countedKind === "tutor_collected").reduce((t, r) => t + toC(r.counted), 0);
    if (baseC === 0) continue;
    const key = b.directPayer || "Direct";
    const g = groupMap.get(key) ?? { payer: key, totalC: 0, students: [] };
    g.totalC += baseC;
    g.students.push(b.student.name);
    groupMap.set(key, g);
  }
  const directGroups = [...groupMap.values()]
    .map((g) => ({ payer: g.payer, total: fromC(g.totalC), students: g.students }))
    .sort((a, b) => (a.payer === "Direct" ? 1 : b.payer === "Direct" ? -1 : a.payer.localeCompare(b.payer)));

  const carrySum = (arr) => fromC(arr.reduce((t, x) => t + toC(x.amount), 0));
  return {
    basis: "received",
    sharePct,
    items,
    itemsTotal,
    blocks,
    lines, // exactly what Mark as sent writes to payee_statement_lines
    feesPaidToPayee,
    payeeOwesMe,
    feesPaidDirect,
    iOwePayee,
    placementBase,
    placementReimbursement,
    placementStudents,
    directGroups,
    net,
    carryForward: {
      unpaid: carry.unpaid,
      paidLater: carry.paidLater,
      writtenOff: carry.writtenOff,
      unpaidTotal: carrySum(carry.unpaid),
      paidLaterTotal: carrySum(carry.paidLater),
      writtenOffTotal: carrySum(carry.writtenOff),
    },
  };
}

const fmtDate = (iso) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-SG", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
};

export async function downloadStatementXlsx({ payee, monthStr, tutorName, statement }) {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Statement");
  const wide = statement.hasPlacement;
  const lastCol = wide ? 7 : 5;
  ws.columns = wide
    ? [{ width: 24 }, { width: 20 }, { width: 10 }, { width: 12 }, { width: 14 }, { width: 22 }, { width: 14 }]
    : [{ width: 24 }, { width: 22 }, { width: 10 }, { width: 12 }, { width: 14 }];
  const money = '"$"#,##0.00';
  const pad = (cells) => {
    const out = [...cells];
    while (out.length < lastCol) out.splice(out.length - 1, 0, "");
    return out;
  };
  // Row with its amount in the last column, label in the first.
  const amountRow = (label, value) => {
    const r = ws.addRow(pad([label, value]));
    r.getCell(lastCol).numFmt = money;
    return r;
  };

  const title = ws.addRow([`${payee.name} — statement for ${monthLabelFromStr(monthStr)}`]);
  title.font = { bold: true, size: 14 };
  ws.addRow([`Tutor: ${tutorName || ""}`]);
  ws.addRow([]);

  for (const b of statement.blocks) {
    const collected =
      b.collectedBy === "me"
        ? b.directPayer
          ? directPayerLabel(b.directPayer)
          : "Paid to tutor"
        : "Paid to agency";
    const head = ws.addRow(
      pad([b.student.name, [b.student.subject, b.student.level].filter(Boolean).join(" · "), collected]),
    );
    head.font = { bold: true };
    head.eachCell({ includeEmpty: true }, (c) => {
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8F5EF" } };
    });
    const colHeads = wide
      ? ["Date", "Subject", "Hours", "Rate", "Billed", `Paid to ${b.placementAgency}`, "Counted"]
      : ["Date", "Subject", "Hours", "Rate", "Amount"];
    const cols = ws.addRow(colHeads);
    cols.font = { italic: true, color: { argb: "FF555555" } };
    for (const r of b.rows) {
      const cells = [fmtDate(r.date), r.subject, r.perSession ? "per session" : r.hours, r.rate, r.amount];
      if (wide) cells.push(r.placementFee > 0 ? r.placementFee : "", r.counted);
      const row = ws.addRow(cells);
      row.getCell(3).numFmt = "0.0#";
      for (let c = 4; c <= lastCol; c++) row.getCell(c).numFmt = money;
    }
    const subCells = ["Total", "", b.hours, "", b.total];
    if (wide) subCells.push(b.placementTotal > 0 ? b.placementTotal : "", b.countedTotal);
    const sub = ws.addRow(subCells);
    sub.font = { bold: true };
    sub.getCell(3).numFmt = "0.0#";
    for (let c = 5; c <= lastCol; c++) sub.getCell(c).numFmt = money;
    ws.addRow([]);
  }

  const sumHead = ws.addRow(["Summary"]);
  sumHead.font = { bold: true, size: 12 };
  amountRow(`Fees paid to ${payee.name}`, statement.feesCollectedByAgency);
  amountRow(`${payee.name} owes you (${statement.sharePct}%)`, statement.agencyOwesMe);
  if (statement.directGroups.length === 0) {
    amountRow("Fees paid directly to you", statement.feesCollectedByMe);
  } else {
    ws.addRow(["Fees paid directly to you"]).font = { bold: true };
    for (const g of statement.directGroups) {
      amountRow(`  ${g.payer} – ${g.students.join(", ")}`, g.total);
    }
    if (statement.directGroups.length > 1) {
      amountRow("  Total paid directly to you", statement.feesCollectedByMe).font = { bold: true };
    }
  }
  amountRow(
    `You owe ${payee.name} (${round2(100 - statement.sharePct)}% of direct fees)`,
    -statement.iOweAgency,
  );
  for (const item of statement.items ?? []) {
    amountRow(item.note ? `${item.description} (${item.note})` : item.description, Number(item.amount));
  }
  const net = amountRow(
    statement.net < 0 ? `Net: you owe ${payee.name}` : `Total ${payee.name} to reimburse you`,
    Math.abs(statement.net),
  );
  net.font = { bold: true };
  if (wide) {
    const note = ws.addRow(["Placement fees paid directly to a referral agency are excluded from the amounts above."]);
    note.font = { italic: true, color: { argb: "FF777777" } };
  }

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${payee.name.replace(/[^\w-]+/g, "_")}_${monthStr}_statement.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
