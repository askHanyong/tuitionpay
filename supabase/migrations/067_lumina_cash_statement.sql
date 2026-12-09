-- ============================================================
-- 067_lumina_cash_statement.sql   (PROPOSED: run manually, propose-stop-review-run)
--
-- Lumina cash statement, Phase 1 (docs/specs/lumina-cash-statement.md).
-- The monthly statement for a payee can count money RECEIVED in the month.
--
--  1. payees.statement_basis        'taught' (today's behaviour) | 'received'
--     payees.received_basis_start   lessons taught before this date never appear on a
--                                   received-basis statement
--     payees.shares_placement_fee   when true the payee reimburses (100 - share_percent)%
--                                   of placement fees
--  2. payee_statement_lines: the lessons a sent statement counted, one row per
--     (lesson, kind). unique (lesson_id, kind) stops a lesson being claimed twice for the
--     same reason. A lesson on a sent statement cannot be deleted (ON DELETE NO ACTION);
--     "Undo sent" deletes the statement and its lines (ON DELETE CASCADE from the statement).
--  3. Lumina is switched to the received basis, starting 2026-11-01, sharing placement fees.
--
-- Existing payees (other agencies) keep working exactly as now: they default to 'taught'.
-- Touches no other table, function or trigger. Safe to re-run.
-- Run in the Supabase SQL Editor; every step is checked and the whole thing rolls back on
-- any failed check.
-- ============================================================

BEGIN;

-- ── 0. Preconditions (abort early with a clear message) ──────────────────────
DO $$
DECLARE
  v_lumina integer;
BEGIN
  IF to_regclass('public.payees') IS NULL
     OR to_regclass('public.payee_statements') IS NULL
     OR to_regclass('public.lessons') IS NULL
     OR to_regclass('public.tutors') IS NULL THEN
    RAISE EXCEPTION 'payees, payee_statements, lessons or tutors is missing. Stop and investigate.';
  END IF;

  SELECT count(*) INTO v_lumina
  FROM public.payees
  WHERE tutor_id = 'e104f920-3926-49f9-b8c5-a63e8103313e'
    AND lower(btrim(name)) = 'lumina';
  IF v_lumina <> 1 THEN
    RAISE EXCEPTION 'Expected exactly 1 payee named Lumina for this tutor, found %. Stop and investigate.', v_lumina;
  END IF;
END $$;

-- ── 1. payees: statement basis ───────────────────────────────────────────────
ALTER TABLE public.payees
  ADD COLUMN IF NOT EXISTS statement_basis text NOT NULL DEFAULT 'taught',
  ADD COLUMN IF NOT EXISTS received_basis_start date,
  ADD COLUMN IF NOT EXISTS shares_placement_fee boolean NOT NULL DEFAULT false;

ALTER TABLE public.payees
  DROP CONSTRAINT IF EXISTS payees_statement_basis_check;
ALTER TABLE public.payees
  ADD CONSTRAINT payees_statement_basis_check
  CHECK (statement_basis IN ('taught', 'received'));

COMMENT ON COLUMN public.payees.statement_basis IS
  'taught = statement counts lessons taught in the month (original behaviour). received = counts money received (paid notices) in the month, plus placement fees by lesson date.';
COMMENT ON COLUMN public.payees.received_basis_start IS
  'Received basis only: lessons taught before this date never appear on a received-basis statement (they were claimed under the old basis).';
COMMENT ON COLUMN public.payees.shares_placement_fee IS
  'When true the payee reimburses (100 - share_percent)% of the placement-fee part of a lesson, counted in the month the lesson is taught.';

-- ── 3. Lumina: received basis from 1 Nov 2026 (before the check below) ───────
UPDATE public.payees
SET statement_basis = 'received',
    received_basis_start = DATE '2026-11-01',
    shares_placement_fee = true
WHERE tutor_id = 'e104f920-3926-49f9-b8c5-a63e8103313e'
  AND lower(btrim(name)) = 'lumina';

-- A received-basis payee must say where the received basis starts.
ALTER TABLE public.payees
  DROP CONSTRAINT IF EXISTS payees_received_basis_start_check;
ALTER TABLE public.payees
  ADD CONSTRAINT payees_received_basis_start_check
  CHECK (statement_basis = 'taught' OR received_basis_start IS NOT NULL);

-- ── 2. payee_statement_lines ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.payee_statement_lines (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tutor_id      uuid NOT NULL REFERENCES public.tutors(id) ON DELETE CASCADE,
  statement_id  uuid NOT NULL REFERENCES public.payee_statements(id) ON DELETE CASCADE,
  lesson_id     uuid NOT NULL REFERENCES public.lessons(id) ON DELETE NO ACTION,
  kind          text NOT NULL CHECK (kind IN ('payee_collected', 'tutor_collected', 'placement')),
  base_amount   numeric(10, 2) NOT NULL,
  amount        numeric(10, 2) NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payee_statement_lines_lesson_kind_key UNIQUE (lesson_id, kind)
);

COMMENT ON TABLE public.payee_statement_lines IS
  'The lessons a SENT received-basis payee statement counted. One row per (lesson, kind); written by Mark as sent, deleted by Undo sent (cascade from the statement). base_amount = the lesson fee part this line is based on; amount = what the line contributes to the statement total (80% / -20% / +20% as per the payee share).';
COMMENT ON COLUMN public.payee_statement_lines.kind IS
  'payee_collected = paid to the agency; tutor_collected = paid directly to the tutor; placement = the placement-fee part of a lesson, counted in the month the lesson was taught.';

CREATE INDEX IF NOT EXISTS payee_statement_lines_statement_idx
  ON public.payee_statement_lines (statement_id);
CREATE INDEX IF NOT EXISTS payee_statement_lines_tutor_idx
  ON public.payee_statement_lines (tutor_id);

ALTER TABLE public.payee_statement_lines ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Tutors view own statement lines"   ON public.payee_statement_lines;
DROP POLICY IF EXISTS "Tutors insert own statement lines" ON public.payee_statement_lines;
DROP POLICY IF EXISTS "Tutors update own statement lines" ON public.payee_statement_lines;
DROP POLICY IF EXISTS "Tutors delete own statement lines" ON public.payee_statement_lines;

CREATE POLICY "Tutors view own statement lines"
  ON public.payee_statement_lines FOR SELECT TO authenticated
  USING (tutor_id = (SELECT auth.uid()));

-- A line must point at the tutor's own statement and the tutor's own lesson.
CREATE POLICY "Tutors insert own statement lines"
  ON public.payee_statement_lines FOR INSERT TO authenticated
  WITH CHECK (
    tutor_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.payee_statements s
      WHERE s.id = payee_statement_lines.statement_id
        AND s.tutor_id = (SELECT auth.uid()))
    AND EXISTS (
      SELECT 1 FROM public.lessons l
      WHERE l.id = payee_statement_lines.lesson_id
        AND l.tutor_id = (SELECT auth.uid()))
  );

CREATE POLICY "Tutors update own statement lines"
  ON public.payee_statement_lines FOR UPDATE TO authenticated
  USING (tutor_id = (SELECT auth.uid()))
  WITH CHECK (
    tutor_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.payee_statements s
      WHERE s.id = payee_statement_lines.statement_id
        AND s.tutor_id = (SELECT auth.uid()))
    AND EXISTS (
      SELECT 1 FROM public.lessons l
      WHERE l.id = payee_statement_lines.lesson_id
        AND l.tutor_id = (SELECT auth.uid()))
  );

CREATE POLICY "Tutors delete own statement lines"
  ON public.payee_statement_lines FOR DELETE TO authenticated
  USING (tutor_id = (SELECT auth.uid()));

REVOKE ALL ON public.payee_statement_lines FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.payee_statement_lines TO authenticated;

-- ── 4. Post-conditions (any failure rolls the whole migration back) ──────────
DO $$
DECLARE
  v_row   public.payees%ROWTYPE;
  v_other integer;
  v_pol   integer;
  v_rls   boolean;
  v_fk    text;
BEGIN
  SELECT * INTO v_row FROM public.payees
  WHERE tutor_id = 'e104f920-3926-49f9-b8c5-a63e8103313e' AND lower(btrim(name)) = 'lumina';
  IF v_row.statement_basis <> 'received'
     OR v_row.received_basis_start <> DATE '2026-11-01'
     OR v_row.shares_placement_fee IS NOT TRUE THEN
    RAISE EXCEPTION 'Lumina was not set up correctly: %, %, %',
      v_row.statement_basis, v_row.received_basis_start, v_row.shares_placement_fee;
  END IF;

  -- Every other payee must still be on the original basis.
  SELECT count(*) INTO v_other FROM public.payees
  WHERE id <> v_row.id AND (statement_basis <> 'taught' OR received_basis_start IS NOT NULL OR shares_placement_fee);
  IF v_other <> 0 THEN
    RAISE EXCEPTION '% other payee(s) changed unexpectedly.', v_other;
  END IF;

  SELECT relrowsecurity INTO v_rls FROM pg_class WHERE oid = 'public.payee_statement_lines'::regclass;
  SELECT count(*) INTO v_pol FROM pg_policies
  WHERE schemaname = 'public' AND tablename = 'payee_statement_lines' AND 'authenticated' = ANY(roles::text[]);
  IF NOT v_rls OR v_pol <> 4 THEN
    RAISE EXCEPTION 'payee_statement_lines RLS/policies not as expected (rls=%, policies=%).', v_rls, v_pol;
  END IF;

  -- lesson_id must be ON DELETE NO ACTION ('a'); statement_id ON DELETE CASCADE ('c').
  SELECT string_agg(a.attname::text || ':' || c.confdeltype::text, ',' ORDER BY a.attname::text)
  INTO v_fk
  FROM pg_constraint c
  JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
  WHERE c.conrelid = 'public.payee_statement_lines'::regclass AND c.contype = 'f'
    AND a.attname IN ('lesson_id', 'statement_id');
  IF v_fk IS DISTINCT FROM 'lesson_id:a,statement_id:c' THEN
    RAISE EXCEPTION 'Foreign key actions not as expected: %', v_fk;
  END IF;
END $$;

COMMIT;

-- ============================================================
-- Read-only checks (run manually after the migration).
-- ============================================================
-- -- V1. Payees and their basis (expect Lumina = received / 2026-11-01 / true; the rest taught / null / false).
-- SELECT name, share_percent, statement_basis, received_basis_start, shares_placement_fee
-- FROM payees WHERE tutor_id = 'e104f920-3926-49f9-b8c5-a63e8103313e' ORDER BY name;
--
-- -- V2. The new table: RLS on, 4 policies for authenticated, none for anon (expect rls = true; 4 rows; no anon privileges).
-- SELECT relname, relrowsecurity AS rls FROM pg_class WHERE oid = 'public.payee_statement_lines'::regclass;
-- SELECT cmd, policyname, roles::text FROM pg_policies WHERE tablename = 'payee_statement_lines' ORDER BY cmd;
-- SELECT grantee, string_agg(privilege_type, ', ' ORDER BY privilege_type) AS privs
-- FROM information_schema.role_table_grants
-- WHERE table_schema = 'public' AND table_name = 'payee_statement_lines' AND grantee IN ('anon', 'authenticated')
-- GROUP BY grantee;
--
-- -- V3. Constraints (expect: unique (lesson_id, kind); FKs lesson_id a = NO ACTION, statement_id c = CASCADE, tutor_id c).
-- SELECT conname, contype, confdeltype FROM pg_constraint
-- WHERE conrelid = 'public.payee_statement_lines'::regclass ORDER BY conname;
--
-- -- V4. No statement lines yet (expect 0) and existing statements untouched.
-- SELECT (SELECT count(*) FROM payee_statement_lines) AS lines,
--        (SELECT count(*) FROM payee_statements)      AS statements;
