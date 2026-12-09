// Phase 4 of docs/specs/lumina-cash-statement.md: Excel + PDF of the money-received statement,
// in the same layout as the Statements page (one block per student, then the summary).
import { monthLabelFromStr, receivedDirectLabel } from "./statement";

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// HanMath_Lumina_statement_Nov_2026.xlsx / .pdf
export function receivedFilename(payee, monthStr, ext) {
  const [y, m] = monthStr.split("-").map(Number);
  const name = String(payee?.name || "Payee").replace(/[^\w-]+/g, "_");
  return `HanMath_${name}_statement_${MON[m - 1]}_${y}.${ext}`;
}

const fmtDay = (iso) => {
  const [, m, d] = iso.split("-").map(Number);
  return `${d} ${MON[m - 1]}`;
};
const money = (n) => `${Number(n) < 0 ? "-" : ""}$${Math.abs(Number(n)).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;

export function statusText(r) {
  if (r.tag) return r.tag;
  if (r.status === "counted") return r.paidOn ? `Paid ${fmtDay(r.paidOn)}` : "Counted";
  if (r.status === "placement") return "Placement fee";
  return "";
}
// red = unpaid, amber = paid after month end, green = counted, grey = other
export const TAG_RGB = {
  unpaid: [153, 27, 27],
  paid_later: [133, 77, 14],
  counted: [21, 128, 61],
  written_off: [107, 114, 128],
  placement: [107, 114, 128],
};
// Cell highlights, like the hand-made statement: light red = not paid, light amber = paid, next statement.
export const TAG_FILL = { unpaid: [254, 226, 226], paid_later: [254, 243, 199] };
const argb = ([r, g, b]) => "FF" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase();

// Everything both exports need, as plain data.
export function buildExportModel({ payee, statement, monthStr }) {
  const owePct = Number((100 - statement.sharePct).toFixed(2));
  const hasPlacement = statement.blocks.some((b) => b.rows.some((r) => r.placementFee > 0));
  const blocks = statement.blocks.map((b) => ({
    name: b.student.name,
    detail: [b.student.subject, b.student.level].filter(Boolean).join(" · "),
    collected:
      b.collectedBy === "me"
        ? receivedDirectLabel(b.directPayer)
        : `Paid to ${payee.name}`,
    placementAgency: b.placementAgency,
    rows: b.rows.map((r) => ({
      date: fmtDay(r.date),
      subject: r.subject,
      hours: r.perSession ? "per session" : Number(r.hours.toFixed(2)),
      rate: r.rate,
      billed: r.amount,
      placement: r.placementFee > 0 ? r.placementFee : null,
      counted: r.counted > 0 ? r.counted : null,
      status: statusText(r),
      tone: r.status,
    })),
  }));
  const summary = [
    { label: `Fees paid to ${payee.name}`, amount: statement.feesPaidToPayee },
    { label: `${payee.name} owes you (${statement.sharePct}%)`, amount: statement.payeeOwesMe },
    { label: "Fees paid directly to you", amount: statement.directGroups.length > 1 ? null : statement.feesPaidDirect },
  ];
  if (statement.directGroups.length > 1) {
    for (const g of statement.directGroups) summary.push({ label: `${g.payer} – ${g.students.join(", ")}`, amount: g.total, sub: true });
    summary.push({ label: "Total paid directly to you", amount: statement.feesPaidDirect, sub: true, bold: true });
  }
  summary.push({ label: `You owe ${payee.name} (${owePct}% of direct fees)`, amount: -statement.iOwePayee });
  if (statement.placementReimbursement > 0) {
    summary.push({
      label: `Placement fee reimbursement (${owePct}% of ${money(statement.placementBase)})`,
      amount: statement.placementReimbursement,
    });
    for (const p of statement.placementStudents) summary.push({ label: p.student, amount: p.base, sub: true });
  }
  for (const i of statement.items) {
    summary.push({ label: i.note ? `${i.description} (${i.note})` : i.description, amount: Number(i.amount) });
  }
  summary.push({
    label: statement.net < 0 ? `Net: you owe ${payee.name}` : `Total ${payee.name} to reimburse you`,
    amount: Math.abs(statement.net),
    bold: true,
    total: true,
  });
  const cf = statement.carryForward;
  const carry = [];
  if (cf.unpaid.length)
    carry.push({
      title: `Not paid — carries forward (${money(cf.unpaidTotal)})`,
      tone: "unpaid",
      text: cf.unpaid.map((c) => `${c.student} ${fmtDay(c.date)} ${money(c.amount)}`).join(" · "),
    });
  if (cf.paidLater.length)
    carry.push({
      title: `Paid after month end — next statement (${money(cf.paidLaterTotal)})`,
      tone: "paid_later",
      text: cf.paidLater.map((c) => `${c.student} ${fmtDay(c.date)} ${money(c.amount)} (paid ${fmtDay(c.paidOn)})`).join(" · "),
    });
  if (cf.writtenOff.length)
    carry.push({
      title: `Written off (${money(cf.writtenOffTotal)})`,
      tone: "written_off",
      text: cf.writtenOff.map((c) => `${c.student} ${fmtDay(c.date)} ${money(c.amount)}`).join(" · "),
    });
  return {
    title: `${payee.name} — statement for ${monthLabelFromStr(monthStr)}`,
    hasPlacement,
    blocks,
    summary,
    carry,
  };
}

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function downloadReceivedXlsx({ payee, monthStr, tutorName, statement }) {
  const m = buildExportModel({ payee, statement, monthStr });
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Statement");
  ws.columns = [
    { width: 24 }, { width: 20 }, { width: 11 }, { width: 11 }, { width: 13 }, { width: 22 }, { width: 13 }, { width: 28 },
  ];
  const fmt = '"$"#,##0.00;[Red]-"$"#,##0.00';
  ws.addRow([m.title]).font = { bold: true, size: 14 };
  ws.addRow([`Tutor: ${tutorName || ""}`]);
  ws.addRow([]);
  for (const b of m.blocks) {
    const head = ws.addRow([b.name, b.detail, "", "", "", "", "", b.collected]);
    head.font = { bold: true };
    head.eachCell({ includeEmpty: true }, (c) => {
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8F5EF" } };
    });
    const cols = ws.addRow(["Date", "Subject", "Hours", "Rate", "Billed", `Paid to ${b.placementAgency || "referral agency"}`, "Counted", "Paid / status"]);
    cols.font = { italic: true, color: { argb: "FF555555" } };
    if (!m.hasPlacement) cols.getCell(6).value = "";
    for (const r of b.rows) {
      const row = ws.addRow([r.date, r.subject, r.hours, r.rate, r.billed, r.placement ?? "", r.counted ?? "", r.status]);
      row.getCell(3).numFmt = "0.0#";
      for (const c of [4, 5, 6, 7]) row.getCell(c).numFmt = fmt;
      const rgb = TAG_RGB[r.tone];
      if (rgb) row.getCell(8).font = { color: { argb: argb(rgb) }, bold: r.tone === "unpaid" };
      if (TAG_FILL[r.tone]) {
        row.getCell(8).fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(TAG_FILL[r.tone]) } };
      }
    }
    ws.addRow([]);
  }
  ws.addRow(["Summary"]).font = { bold: true, size: 12 };
  for (const s of m.summary) {
    const row = ws.addRow([(s.sub ? "   " : "") + s.label, "", "", "", "", "", s.amount ?? ""]);
    row.getCell(7).numFmt = fmt;
    if (s.bold) row.font = { bold: true };
    if (s.total) row.eachCell({ includeEmpty: true }, (c) => (c.border = { top: { style: "thin" } }));
  }
  if (m.carry.length) ws.addRow([]);
  for (const c of m.carry) {
    const t = ws.addRow([c.title]);
    t.font = { bold: true, color: { argb: argb(TAG_RGB[c.tone]) } };
    const d = ws.addRow([c.text]);
    d.getCell(1).alignment = { wrapText: true, vertical: "top" };
    ws.mergeCells(d.number, 1, d.number, 8);
    d.height = 15 * Math.max(1, Math.ceil(c.text.length / 110));
  }
  const buffer = await wb.xlsx.writeBuffer();
  download(
    new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
    receivedFilename(payee, monthStr, "xlsx"),
  );
}

export async function downloadReceivedPdf({ payee, monthStr, tutorName, statement }) {
  const m = buildExportModel({ payee, statement, monthStr });
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "pt", format: "a4", orientation: "landscape" });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const mx = 40;
  const right = W - mx;
  let y = 44;
  const room = (n) => {
    if (y + n > H - 40) {
      doc.addPage();
      y = 44;
    }
  };
  const clean = (t) => String(t ?? "").replace(/[^\x20-\x7E\u2212\u2013\u2014\u00B7]/g, "");
  // jsPDF's built-in fonts lack "−", "·" renders fine in WinAnsi; use ASCII-safe replacements.
  const safe = (t) => clean(t).replace(/−/g, "-");
  doc.setFont("helvetica", "bold").setFontSize(15).setTextColor(27, 45, 79);
  doc.text(safe(m.title), mx, y);
  y += 16;
  doc.setFont("helvetica", "normal").setFontSize(10).setTextColor(90, 90, 90);
  doc.text(safe(`Tutor: ${tutorName || ""}`), mx, y);
  y += 20;

  // column x positions: right edge of numeric columns
  const colX = { date: mx + 6, subject: mx + 80, hours: mx + 300, rate: mx + 360, billed: mx + 430, place: mx + 520, counted: mx + 600, status: mx + 612 };
  for (const b of m.blocks) {
    room(70);
    doc.setFillColor(232, 245, 239).rect(mx, y - 11, right - mx, 17, "F");
    doc.setFont("helvetica", "bold").setFontSize(10).setTextColor(20, 20, 20);
    doc.text(safe(b.name), mx + 6, y);
    doc.setFont("helvetica", "normal").setTextColor(90, 90, 90);
    doc.text(safe(b.detail), mx + 6 + doc.getTextWidth(safe(b.name)) + 8, y);
    doc.text(safe(b.collected), right - 6, y, { align: "right" });
    y += 15;
    doc.setFontSize(8).setTextColor(110, 110, 110).setFont("helvetica", "italic");
    doc.text("Date", colX.date, y);
    doc.text("Subject", colX.subject, y);
    doc.text("Hours", colX.hours, y, { align: "right" });
    doc.text("Rate", colX.rate, y, { align: "right" });
    doc.text("Billed", colX.billed, y, { align: "right" });
    if (m.hasPlacement) doc.text(safe(`Paid to ${b.placementAgency || "agency"}`), colX.place, y, { align: "right" });
    doc.text("Counted", colX.counted, y, { align: "right" });
    doc.text("Paid / status", colX.status, y);
    y += 12;
    doc.setFont("helvetica", "normal").setFontSize(9);
    for (const r of b.rows) {
      room(14);
      doc.setTextColor(30, 30, 30);
      doc.text(r.date, colX.date, y);
      doc.text(safe(r.subject), colX.subject, y);
      doc.text(String(r.hours), colX.hours, y, { align: "right" });
      doc.text(money(r.rate), colX.rate, y, { align: "right" });
      doc.text(money(r.billed), colX.billed, y, { align: "right" });
      if (m.hasPlacement && r.placement != null) {
        doc.setTextColor(...TAG_RGB.paid_later);
        doc.text(money(r.placement), colX.place, y, { align: "right" });
        doc.setTextColor(30, 30, 30);
      }
      doc.text(r.counted != null ? money(r.counted) : "-", colX.counted, y, { align: "right" });
      if (TAG_FILL[r.tone]) {
        doc.setFillColor(...TAG_FILL[r.tone]).rect(colX.status - 3, y - 9, right - colX.status + 3, 12, "F");
      }
      doc.setTextColor(...(TAG_RGB[r.tone] ?? [60, 60, 60]));
      doc.text(safe(r.status), colX.status, y);
      y += 13;
    }
    y += 8;
  }

  room(40 + m.summary.length * 14); // keep the summary together on one page
  doc.setFont("helvetica", "bold").setFontSize(11).setTextColor(27, 45, 79);
  doc.text("Summary", mx, y);
  y += 16;
  for (const s of m.summary) {
    room(s.total ? 26 : 15);
    if (s.total) {
      doc.setDrawColor(150, 150, 150).line(mx, y - 11, right, y - 11);
      y += 2;
    }
    doc.setFont("helvetica", s.bold ? "bold" : "normal").setFontSize(s.total ? 11 : 10);
    doc.setTextColor(s.sub ? 90 : 20, s.sub ? 90 : 20, s.sub ? 90 : 20);
    doc.text(safe(s.label), mx + (s.sub ? 14 : 0), y);
    if (s.amount != null) doc.text(money(s.amount), right, y, { align: "right" });
    y += s.total ? 16 : 14;
  }
  for (const c of m.carry) {
    y += 8;
    const lines = doc.setFont("helvetica", "normal").setFontSize(9).splitTextToSize(safe(c.text), right - mx);
    room(18 + lines.length * 11);
    doc.setFont("helvetica", "bold").setFontSize(10).setTextColor(...TAG_RGB[c.tone]);
    doc.text(safe(c.title), mx, y);
    y += 13;
    doc.setFont("helvetica", "normal").setFontSize(9);
    doc.text(lines, mx, y);
    y += lines.length * 11;
  }
  doc.save(receivedFilename(payee, monthStr, "pdf"));
}
