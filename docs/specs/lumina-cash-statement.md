# Spec — Lumina statement by money received (8 Dec 2026)

## Goal
Make the monthly Lumina statement count **money received in the month**, so it matches Hanyong's hand-made November 2026 statement (`HanMath_Lumina_statement_Nov_2026.pdf`). Build on the existing Statements page (`/statements`, `src/lib/statement.js`, `src/pages/Statements.jsx`, tables `payees`, `payee_statements`, `payee_claim_items`). Other agencies keep working as they do now.

## Decisions (confirmed by Hanyong, 8 Dec)
1. The Lumina statement counts money received, **starting with November 2026**. Lessons taught before 1 Nov 2026 were claimed under October's statement, which used the old "lessons taught" basis, so they never appear on a received-basis statement, even when they were paid in November (Allegra $600, Avish $300, Chen Junqi $780, all paid 2 Nov).
2. **Paid to Lumina** (`fee_collected_by = 'payee'`): a lesson counts once its notice is marked paid. Lumina owes the tutor `share_percent` (80%) of the counted amount.
3. **Paid directly to the tutor** (`fee_collected_by = 'me'`, e.g. Vannrezo, and Chen Junqi via SSEC): counts once paid. The tutor owes Lumina `100 − share_percent` (20%).
4. **Mindflex placement fees**: the part of a lesson's fee that went to Mindflex (the existing `placement_fee_*` logic) is never counted as Lumina money. Lumina reimburses the tutor `100 − share_percent` (20%) of it. This counts in the **month the lesson is taught**, whether or not it has been paid, because the parent pays Mindflex directly.
5. Lessons that were taught but are unpaid get listed, not counted, and carry forward to the next statement automatically.
6. Edulab (its own payee) and students with no payee (Laurel, Angie, etc.) stay off the Lumina statement. This already works.
7. **Total** = 80% × (paid to Lumina) − 20% × (paid directly to tutor) + 20% × (placement fees in month) + manual items.

### November 2026 check figures (must reproduce exactly)
| Line | Base | Result |
|---|---|---|
| Fees paid to Lumina in Nov | $4,045 | Lumina owes $3,236 |
| Paid directly to Hanyong (Vannrezo) | $960 | −$192 |
| Placement fees (Alice $300, Alyssa $260, Charlotte $450, Liam $450) | $1,460 | +$292 |
| **Total Lumina to reimburse** | | **$3,336** |

Carry forward to December: Avani 7 Nov $300 and 11 Nov $450 (unpaid); Samuel 5/12/19/25 Nov $780 (paid 3 Dec); Chen Junqi 2 and 23 Nov $390 (unpaid, SSEC).

(Allegra's 24 Nov lesson was on a stray $300 notice marked paid 4 Dec. This was fixed by hand on 8 Dec: the lesson was moved onto the $1,200 notice paid 25 Nov and the stray notice deleted. See Phase 0.)

## Phase 0 — Fixes that protect the figures
**0a. Close-off leaves out a lesson on the last day.** Allegra's $1,200 close-off notice (3–24 Nov) was created at 6:54pm on 24 Nov. That day's lesson wasn't attached, probably because it wasn't marked done yet, so the 30 Nov monthly run put it on a new $300 notice and it was billed twice. Find the close-off code and report what it attaches. Proposed fix: attach every non-cancelled lesson for that student dated on or before `period_end` that isn't already on a notice, and make `amount_due` match those lessons. Also add a check that lists any notice where `amount_due` ≠ the total of its lessons. Today there are none.

**0b. Pick the paid date.** If "Mark as paid" always stamps today's time, add a date picker that defaults to today, so a payment marked late (e.g. received 25 Nov, clicked 4 Dec) lands in the right month. Report first whether this already exists.

**0c. Deleting a lesson that is on a notice.** *(Added from Hanyong's message of 9 Dec; replace this section with the latest uploaded spec text if it differs.)*
- Deleting a lesson on a **paid or written-off** notice shows a warning with Confirm / Cancel. The notice amount is never changed.
- Deleting a lesson on a **pending close-off** notice needs no warning, but the notice's `amount_due` must become the total of its remaining lessons, and the notice is removed when no lessons are left. (Automatic pending notices already rebuild themselves.)
- Later, in Phase 1: a lesson on a sent Lumina statement can't be deleted (FK RESTRICT). The app explains why and suggests Undo sent first.
- Nice to have: an "Undo delete" toast.

## Phase 1 — Database (one migration, next free number)
- `payees.statement_basis text not null default 'taught' check (statement_basis in ('taught','received'))`
- `payees.received_basis_start date`: lessons taught before this date never appear on received-basis statements.
- `payees.shares_placement_fee boolean not null default false`: when true, the payee reimburses `100 − share_percent` of placement fees.
- New table `payee_statement_lines` (`id`, `tutor_id`, `statement_id` → `payee_statements` on delete cascade, `lesson_id` → `lessons`, `kind` in (`payee_collected`, `tutor_collected`, `placement`), `base_amount numeric`, `amount numeric`, `created_at`), with **unique (lesson_id, kind)** so a lesson can't be claimed twice for the same reason. RLS: `tutor_id = auth.uid()`.
- Set Lumina: `statement_basis = 'received'`, `received_basis_start = '2026-11-01'`, `shares_placement_fee = true`.
- Note: one lesson can have two kinds on different statements (Liam 16 Nov: $150 placement counted in November because it was taught then, $75 Lumina money counted when paid).

## Phase 2 — Statement maths (`statement.js`, pure function + tests)
For payee P and month M, on the received basis (Singapore time throughout):
- **A. Paid to Lumina:** completed lessons of P's students with `fee_collected_by = 'payee'`, `lesson_date ≥ received_basis_start`, notice `status = 'paid'`, paid date ≤ end of M, and no `payee_collected` line yet. Amount = lesson fee − placement portion. Skip lines that come to $0.
- **B. Paid directly to tutor:** same, for `fee_collected_by = 'me'`, with no `tutor_collected` line yet.
- **C. Placement:** completed lessons with `lesson_date` ≤ end of M and ≥ `received_basis_start`, placement portion > 0, no `placement` line yet.
- "Paid date ≤ end of M" (not just "within M") means a payment marked after its statement went out still gets picked up next time.
- **Shown, not counted:** taught-but-unpaid lessons ("Not paid — carries forward", red); lessons paid after end of M ("Paid 3 Dec — next statement", amber); written-off lessons ("Written off").
- Reuse the existing lesson-amount and placement-fee functions; don't write new ones. Page through results (Supabase caps at 1,000 rows).
- Unit test: a November fixture must give A $4,045, B $960, C $1,460, total $3,336.
- Agencies on the `taught` basis use the existing maths unchanged.

## Phase 3 — Statements page
- In the payee manager: Count by (Lessons taught / Money received), start date, and "Agency shares placement fees".
- Layout matching the PDF: one block per student (name, subject · level, who collects: "Paid to Lumina" / "Paid directly to me" plus who paid if recorded). Columns: Date, Subject, Hours, Rate, Billed, Paid to Mindflex, Counted, Paid date / status tag. Then a summary in this order: Fees paid to Lumina → Lumina owes you 80% → Fees paid directly to you → You owe Lumina 20% → Placement fee reimbursement 20% (listing students and amounts) → manual items → **Total Lumina to reimburse you**.
- **Mark as sent** writes the lines (Phase 1 table) and freezes `claimed_total`. **Undo sent** deletes them, and only while the statement isn't marked reimbursed. Only one statement per payee per month.

## Phase 4 — Export
Excel (update the existing exceljs export) and PDF, both in the Phase 3 layout, with red/amber tags. File name: `HanMath_Lumina_statement_<Mon>_<YYYY>`.

## Rollout check
After Phase 3, generate November 2026 for Lumina. It must show $3,336 with the carry-forward list above. Hanyong then clicks Mark as sent for November (his hand-made one already went to Lumina). December should then start with Samuel's $780 (paid 3 Dec) and Allegra's 24 Nov lesson already claimed. Claude checks the figures against the database before merging each PR.

## Phase prompts (paste to Code)
- **P0:** "Read docs/specs/lumina-cash-statement.md first. Do Phase 0 only. Report how close-off attaches lessons and whether Mark as paid lets me choose the date before changing anything."
- **P1:** "Read docs/specs/lumina-cash-statement.md. Propose the Phase 1 migration SQL only (BEGIN/COMMIT, with checks). Don't run it; I'll run it in Supabase."
- **P2:** "Read docs/specs/lumina-cash-statement.md. Do Phase 2 in src/lib/statement.js with the November test. Show me the test output."
- **P3:** "Read docs/specs/lumina-cash-statement.md. Do Phase 3 on a branch and open a PR."
- **P4:** "Read docs/specs/lumina-cash-statement.md. Do Phase 4 on a branch and open a PR."
