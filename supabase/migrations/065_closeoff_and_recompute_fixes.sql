-- ============================================================
-- 065_closeoff_and_recompute_fixes.sql   (PROPOSED: run manually, propose-stop-review-run)
--
-- Lumina cash statement, Phase 0a. Notice totals must always match the lessons
-- attached to them, and a lesson dated inside a close-off notice's period must
-- not be billed twice.
--
--  1. lesson_fee_amount(): the per-lesson fee expression already used by
--     recompute_payment_cycles / create_manual_closeout_cycle, as one function.
--  2. create_manual_closeout_cycle(student, include_lesson_ids DEFAULT NULL):
--     replaces the 1-argument version (dropped first so calls stay unambiguous).
--     Attaches every completed, unattached lesson, plus the lessons whose ids the
--     app passes (not-done lessons dated today or earlier that the tutor chose to
--     mark done and include). Those are marked done and attached in ONE statement,
--     so the recompute trigger cannot grab them first. amount_due = sum of exactly
--     the attached lessons.
--  3. attach_lessons_to_manual_notices(student): internal helper. A completed,
--     unattached lesson dated inside a manual notice's period is attached to it:
--       - pending notice: attached, and amount_due becomes the sum of its lessons;
--       - paid / written-off notice: amount_due is NEVER changed. The lesson is
--         attached only if the notice's amount already has room for it
--         (amount_due >= attached lessons + this lesson); otherwise it stays
--         unattached (so it is billed on its own) and a WARNING is raised.
--  4. recompute_payment_cycles(): migration 058 body, plus a call to the helper
--     (after the automatic pending notices are cleared, before lessons are grouped).
--
-- Does not touch RLS, tables, columns, other functions or triggers.
-- ============================================================

BEGIN;

-- ── 1. fee expression ────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.lesson_fee_amount(
  p_rate_type text, p_rate numeric, p_duration_minutes integer, p_hourly_rate numeric
) RETURNS numeric
LANGUAGE sql IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN p_rate_type = 'per_session' THEN COALESCE(p_rate, p_hourly_rate, 0)
    ELSE (p_duration_minutes / 60.0) * COALESCE(p_rate, p_hourly_rate, 0)
  END;
$$;

-- ── 3. helper used by recompute ──────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.attach_lessons_to_manual_notices(p_student_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_hourly numeric(10, 2);
  l        record;
  c        record;
  v_fee    numeric;
  v_linked numeric;
  v_done   boolean;
BEGIN
  SELECT hourly_rate INTO v_hourly FROM students WHERE id = p_student_id;

  FOR l IN
    SELECT id, lesson_date, rate_type, rate, duration_minutes
    FROM lessons
    WHERE student_id = p_student_id
      AND is_completed
      AND payment_cycle_id IS NULL
    ORDER BY lesson_date, created_at
  LOOP
    v_fee  := lesson_fee_amount(l.rate_type, l.rate, l.duration_minutes, v_hourly);
    v_done := FALSE;

    FOR c IN
      SELECT id, status, amount_due
      FROM payment_cycles
      WHERE student_id = p_student_id
        AND is_manual_closeout
        AND l.lesson_date BETWEEN period_start AND period_end
      ORDER BY (status IN ('pending', 'overdue')) DESC, created_at
    LOOP
      SELECT COALESCE(SUM(lesson_fee_amount(x.rate_type, x.rate, x.duration_minutes, v_hourly)), 0)
      INTO v_linked
      FROM lessons x WHERE x.payment_cycle_id = c.id;

      IF c.status IN ('pending', 'overdue') THEN
        UPDATE lessons SET payment_cycle_id = c.id WHERE id = l.id;
        UPDATE payment_cycles SET amount_due = v_linked + v_fee WHERE id = c.id;
        v_done := TRUE;
        EXIT;
      ELSIF c.amount_due >= v_linked + v_fee - 0.005 THEN
        -- Paid / written off: amount_due is left exactly as it is; the notice
        -- already had room for this lesson (e.g. it was detached by mistake).
        UPDATE lessons SET payment_cycle_id = c.id WHERE id = l.id;
        v_done := TRUE;
        EXIT;
      END IF;
    END LOOP;

    IF NOT v_done AND EXISTS (
      SELECT 1 FROM payment_cycles
      WHERE student_id = p_student_id AND is_manual_closeout
        AND l.lesson_date BETWEEN period_start AND period_end
    ) THEN
      RAISE WARNING
        'Lesson % (%) falls inside a paid/written-off close-off notice that cannot cover it; left unattached.',
        l.id, l.lesson_date;
    END IF;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.attach_lessons_to_manual_notices(uuid) FROM PUBLIC, anon, authenticated;

-- ── 2. close-off ─────────────────────────────────────────────────────────────
DROP FUNCTION IF EXISTS public.create_manual_closeout_cycle(uuid);

CREATE FUNCTION public.create_manual_closeout_cycle(
  p_student_id         uuid,
  p_include_lesson_ids uuid[] DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tutor_id     uuid;
  v_hourly_rate  numeric(10, 2);
  v_cycle_id     uuid;
  v_period_start date;
  v_period_end   date;
  v_amount       numeric(10, 2);
  v_lesson_ids   uuid[];
  v_today        date := (now() AT TIME ZONE 'Asia/Singapore')::date;
  v_bad          integer;
BEGIN
  SELECT tutor_id, hourly_rate INTO v_tutor_id, v_hourly_rate
  FROM students WHERE id = p_student_id;

  IF v_tutor_id IS NULL THEN
    RAISE EXCEPTION 'Student not found.';
  END IF;
  IF v_tutor_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'You do not own this student.';
  END IF;

  -- Lessons the tutor chose to mark done and include must be this student's,
  -- not cancelled, not already on a notice, and dated today (Singapore) or earlier.
  IF p_include_lesson_ids IS NOT NULL AND ARRAY_LENGTH(p_include_lesson_ids, 1) > 0 THEN
    SELECT COUNT(*) INTO v_bad
    FROM UNNEST(p_include_lesson_ids) AS i(id)
    WHERE NOT EXISTS (
      SELECT 1 FROM lessons l
      WHERE l.id = i.id
        AND l.student_id = p_student_id
        AND l.payment_cycle_id IS NULL
        AND l.lesson_date <= v_today
        AND l.status IS DISTINCT FROM 'cancelled'
    );
    IF v_bad > 0 THEN
      RAISE EXCEPTION 'Some lessons cannot be included (wrong student, already billed, cancelled, or dated in the future).';
    END IF;
  END IF;

  SELECT ARRAY_AGG(id ORDER BY lesson_date, created_at)
  INTO v_lesson_ids
  FROM lessons
  WHERE student_id = p_student_id
    AND payment_cycle_id IS NULL
    AND (is_completed OR id = ANY(COALESCE(p_include_lesson_ids, ARRAY[]::uuid[])));

  IF v_lesson_ids IS NULL OR ARRAY_LENGTH(v_lesson_ids, 1) = 0 THEN
    RAISE EXCEPTION 'Nothing to bill: no completed lessons are waiting to be grouped.';
  END IF;

  SELECT MIN(lesson_date), MAX(lesson_date)
  INTO v_period_start, v_period_end
  FROM lessons WHERE id = ANY(v_lesson_ids);

  SELECT COALESCE(SUM(lesson_fee_amount(rate_type, rate, duration_minutes, v_hourly_rate)), 0)
  INTO v_amount
  FROM lessons WHERE id = ANY(v_lesson_ids);

  INSERT INTO payment_cycles
    (tutor_id, student_id, period_start, period_end, amount_due, status, is_manual_closeout)
  VALUES
    (v_tutor_id, p_student_id, v_period_start, v_period_end, v_amount, 'pending', TRUE)
  RETURNING id INTO v_cycle_id;

  -- One statement: attach AND mark done, so the recompute trigger sees them linked.
  UPDATE lessons
  SET payment_cycle_id = v_cycle_id, is_completed = TRUE
  WHERE id = ANY(v_lesson_ids);

  RETURN v_cycle_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_manual_closeout_cycle(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_manual_closeout_cycle(uuid, uuid[]) TO authenticated;

-- ── 4. recompute_payment_cycles: migration 058 + the helper call ─────────────
CREATE OR REPLACE FUNCTION public.recompute_payment_cycles(
  p_student_id uuid,
  p_tutor_id   uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_hourly_rate    numeric(10, 2);
  v_payment_mode   text;
  v_cycle_count    integer;
  v_custom_day     integer;
  group_size       integer;
  i                integer;
  cycle_id         uuid;
  chunk_lesson_ids uuid[];
  v_period_start   date;
  v_period_end     date;
  v_amount         numeric(10, 2);
  month_rec        record;
  v_due_date       date;
  v_today          date := current_date;
  unlinked_ids     uuid[];
  total_unlinked   integer;
  num_new_groups   integer;
  v_owner          uuid;
BEGIN
  SELECT tutor_id INTO v_owner FROM students WHERE id = p_student_id;

  IF v_owner IS NOT NULL THEN
    IF p_tutor_id IS DISTINCT FROM v_owner THEN
      RAISE EXCEPTION 'Tutor does not own this student.';
    END IF;
    IF auth.uid() IS NOT NULL AND auth.uid() IS DISTINCT FROM v_owner THEN
      RAISE EXCEPTION 'You do not own this student.';
    END IF;
  END IF;

  SELECT hourly_rate, payment_mode, payment_cycle_count, payment_custom_day
  INTO v_hourly_rate, v_payment_mode, v_cycle_count, v_custom_day
  FROM students WHERE id = p_student_id;

  IF v_payment_mode IN ('lessons', 'per_lesson') THEN
    group_size := CASE
      WHEN v_payment_mode = 'per_lesson' THEN 1
      ELSE COALESCE(v_cycle_count, 4)
    END;

    UPDATE lessons SET payment_cycle_id = NULL
    WHERE student_id = p_student_id
      AND (
        payment_cycle_id IS NULL
        OR payment_cycle_id IN (
          SELECT id FROM payment_cycles
          WHERE student_id = p_student_id
            AND is_manual_closeout = FALSE
            AND status = 'pending'
        )
      );

    DELETE FROM payment_cycles
    WHERE student_id = p_student_id
      AND is_manual_closeout = FALSE
      AND status = 'pending';

    PERFORM attach_lessons_to_manual_notices(p_student_id);   -- <-- NEW in 065

    SELECT ARRAY_AGG(id ORDER BY lesson_date, created_at)
    INTO unlinked_ids
    FROM lessons
    WHERE student_id = p_student_id
      AND is_completed
      AND payment_cycle_id IS NULL;

    total_unlinked := COALESCE(ARRAY_LENGTH(unlinked_ids, 1), 0);
    num_new_groups := total_unlinked / group_size;

    FOR i IN 1..num_new_groups LOOP
      chunk_lesson_ids := unlinked_ids[((i-1)*group_size + 1) : (i*group_size)];

      SELECT MIN(lesson_date), MAX(lesson_date)
      INTO v_period_start, v_period_end
      FROM lessons WHERE id = ANY(chunk_lesson_ids);

      SELECT COALESCE(SUM(
        CASE
          WHEN rate_type = 'per_session' THEN COALESCE(rate, v_hourly_rate, 0)
          ELSE (duration_minutes / 60.0) * COALESCE(rate, v_hourly_rate, 0)
        END
      ), 0)
      INTO v_amount
      FROM lessons WHERE id = ANY(chunk_lesson_ids);

      INSERT INTO payment_cycles
        (tutor_id, student_id, period_start, period_end, amount_due, status)
      VALUES
        (p_tutor_id, p_student_id, v_period_start, v_period_end, v_amount, 'pending')
      RETURNING id INTO cycle_id;

      UPDATE lessons SET payment_cycle_id = cycle_id
      WHERE id = ANY(chunk_lesson_ids);
    END LOOP;

  ELSIF v_payment_mode IN ('monthly', 'custom_date') THEN

    UPDATE lessons SET payment_cycle_id = NULL
    WHERE student_id = p_student_id
      AND (
        payment_cycle_id IS NULL
        OR payment_cycle_id IN (
          SELECT id FROM payment_cycles
          WHERE student_id = p_student_id
            AND is_manual_closeout = FALSE
            AND status = 'pending'
        )
      );

    DELETE FROM payment_cycles
    WHERE student_id = p_student_id
      AND is_manual_closeout = FALSE
      AND status = 'pending';

    PERFORM attach_lessons_to_manual_notices(p_student_id);   -- <-- NEW in 065

    FOR month_rec IN
      SELECT DATE_TRUNC('month', lesson_date)::date AS month_start,
             ARRAY_AGG(id ORDER BY lesson_date, created_at) AS lesson_ids
      FROM lessons
      WHERE student_id = p_student_id
        AND is_completed
        AND payment_cycle_id IS NULL
      GROUP BY DATE_TRUNC('month', lesson_date)
      ORDER BY month_start
    LOOP
      IF v_payment_mode = 'monthly' THEN
        v_due_date := (month_rec.month_start + INTERVAL '1 month' - INTERVAL '1 day')::date;
      ELSE
        v_due_date := LEAST(
          (month_rec.month_start + ((COALESCE(v_custom_day, 1) - 1) || ' days')::interval)::date,
          (month_rec.month_start + INTERVAL '1 month' - INTERVAL '1 day')::date
        );
      END IF;

      IF v_today < v_due_date THEN CONTINUE; END IF;

      v_period_start := month_rec.month_start;

      SELECT COALESCE(SUM(
        CASE
          WHEN rate_type = 'per_session' THEN COALESCE(rate, v_hourly_rate, 0)
          ELSE (duration_minutes / 60.0) * COALESCE(rate, v_hourly_rate, 0)
        END
      ), 0)
      INTO v_amount
      FROM lessons WHERE id = ANY(month_rec.lesson_ids);

      SELECT id INTO cycle_id
      FROM payment_cycles
      WHERE student_id = p_student_id
        AND period_start >= month_rec.month_start
        AND period_start < (month_rec.month_start + INTERVAL '1 month')
        AND is_manual_closeout = FALSE
        AND status = 'pending'
      ORDER BY created_at
      LIMIT 1;

      IF cycle_id IS NOT NULL THEN
        UPDATE payment_cycles
        SET period_start = v_period_start,
            period_end   = v_due_date,
            amount_due   = CASE WHEN status = 'pending' THEN v_amount ELSE amount_due END
        WHERE id = cycle_id;
      ELSE
        INSERT INTO payment_cycles
          (tutor_id, student_id, period_start, period_end, amount_due, status)
        VALUES
          (p_tutor_id, p_student_id, v_period_start, v_due_date, v_amount, 'pending')
        RETURNING id INTO cycle_id;
      END IF;

      UPDATE lessons SET payment_cycle_id = cycle_id
      WHERE id = ANY(month_rec.lesson_ids);
    END LOOP;
  END IF;

  DELETE FROM payment_cycles pc
  WHERE pc.student_id = p_student_id
    AND pc.status = 'pending'
    AND pc.is_manual_closeout = FALSE
    AND NOT EXISTS (SELECT 1 FROM lessons l WHERE l.payment_cycle_id = pc.id);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.recompute_payment_cycles(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.recompute_payment_cycles(uuid, uuid) TO authenticated, service_role;

COMMIT;

-- ============================================================
-- Read-only checks (run manually after the migration; replace <TUTOR_ID>).
-- ============================================================
-- -- M1. Notices whose amount_due differs from the total of their lessons
-- --     (the app's month-close page shows the same warning). Expect 0 rows.
-- SELECT pc.id, s.name, pc.period_start, pc.period_end, pc.status, pc.is_manual_closeout,
--        pc.amount_due,
--        coalesce(t.total, 0)                  AS lessons_total,
--        pc.amount_due - coalesce(t.total, 0)  AS difference
-- FROM payment_cycles pc
-- JOIN students s ON s.id = pc.student_id
-- LEFT JOIN LATERAL (
--   SELECT sum(lesson_fee_amount(l.rate_type, l.rate, l.duration_minutes, s.hourly_rate)) AS total
--   FROM lessons l WHERE l.payment_cycle_id = pc.id
-- ) t ON true
-- WHERE pc.tutor_id = '<TUTOR_ID>'
--   AND abs(pc.amount_due - coalesce(t.total, 0)) > 0.01
-- ORDER BY pc.period_end DESC;
--
-- -- M2. Completed lessons that are not on any notice but sit inside a manual
-- --     close-off notice's period (possible double billing). Expect 0 rows.
-- SELECT s.name, l.lesson_date, pc.id AS notice_id, pc.status, pc.amount_due
-- FROM lessons l
-- JOIN students s ON s.id = l.student_id
-- JOIN payment_cycles pc ON pc.student_id = l.student_id AND pc.is_manual_closeout
--      AND l.lesson_date BETWEEN pc.period_start AND pc.period_end
-- WHERE l.tutor_id = '<TUTOR_ID>' AND l.is_completed AND l.payment_cycle_id IS NULL;
--
-- -- M3. Functions in place (expect 1 row each; create_manual_closeout_cycle shows (uuid, uuid[])).
-- SELECT proname, pg_get_function_identity_arguments(oid)
-- FROM pg_proc WHERE proname IN
--   ('create_manual_closeout_cycle','attach_lessons_to_manual_notices','lesson_fee_amount','recompute_payment_cycles');
