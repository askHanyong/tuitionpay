import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildReceivedStatement } from "../src/lib/statement.js";
import { buildExportModel, receivedFilename } from "../src/lib/receivedExport.js";

const F = JSON.parse(fs.readFileSync(new URL("./fixtures/lumina_real_fixture_2026-12-09.json", import.meta.url), "utf8"));
const st = buildReceivedStatement({ payee: F.payee, students: F.students, lessons: F.lessons, cycles: F.payment_cycles, range: { start: "2026-11-01", end: "2026-12-01" } });

test("file name", () => {
  assert.equal(receivedFilename({ name: "Lumina" }, "2026-11", "xlsx"), "HanMath_Lumina_statement_Nov_2026.xlsx");
  assert.equal(receivedFilename({ name: "Lumina" }, "2026-11", "pdf"), "HanMath_Lumina_statement_Nov_2026.pdf");
});
test("export model matches the statement (Nov 2026: $3,336)", () => {
  const m = buildExportModel({ payee: F.payee, statement: st, monthStr: "2026-11" });
  const last = m.summary[m.summary.length - 1];
  assert.equal(last.amount, 3336);
  assert.equal(m.summary.map((s) => s.label)[0], "Fees paid to Lumina");
  assert.ok(m.hasPlacement);
  assert.equal(m.carry.length, 2);
  assert.match(m.carry[0].text, /Avani 07-Nov-2026 \$300\.00/);
  const tones = new Set(m.blocks.flatMap((b) => b.rows.map((r) => r.tone)));
  assert.ok(tones.has("unpaid") && tones.has("paid_later"));
});

import { receivedDirectLabel } from "../src/lib/statement.js";
import { TAG_FILL } from "../src/lib/receivedExport.js";
test("header shows direct_payer exactly as saved; empty falls back", () => {
  assert.equal(receivedDirectLabel("Paid to Hanyong by Parent"), "Paid to Hanyong by Parent");
  assert.equal(receivedDirectLabel("Parent pays directly to me"), "Parent pays directly to me");
  assert.equal(receivedDirectLabel("SSEC"), "SSEC");
  assert.equal(receivedDirectLabel(""), "Paid to Hanyong by Parent");
  assert.equal(receivedDirectLabel(null), "Paid to Hanyong by Parent");
  const m = buildExportModel({ payee: F.payee, statement: st, monthStr: "2026-11" });
  assert.ok(!m.blocks.some((b) => /Paid directly by/.test(b.collected)));
});
test("unpaid and paid-later have different highlight fills", () => {
  assert.notDeepEqual(TAG_FILL.unpaid, TAG_FILL.paid_later);
});
