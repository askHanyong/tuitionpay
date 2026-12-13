-- 069_student_school_and_final_exam.sql
-- Two optional fields on each student:
--   school            free text, e.g. 'ACS (Independent)'
--   final_exam_month  date, always the 1st of the month, e.g. 2027-11-01
-- Additive only: both nullable, no defaults, existing rows untouched.
BEGIN;

DO $$
BEGIN
  IF to_regclass('public.students') IS NULL THEN
    RAISE EXCEPTION 'students is missing. Stop and investigate.';
  END IF;
END $$;

ALTER TABLE public.students
  ADD COLUMN IF NOT EXISTS school text,
  ADD COLUMN IF NOT EXISTS final_exam_month date;

ALTER TABLE public.students
  DROP CONSTRAINT IF EXISTS students_final_exam_month_first_of_month_check;
ALTER TABLE public.students
  ADD CONSTRAINT students_final_exam_month_first_of_month_check
  CHECK (final_exam_month IS NULL OR EXTRACT(day FROM final_exam_month) = 1);

COMMENT ON COLUMN public.students.school IS
  'Optional. The student''s school, free text (e.g. ACS (Independent)).';
COMMENT ON COLUMN public.students.final_exam_month IS
  'Optional. Month of the student''s final exam, stored as the 1st of that month (e.g. 2027-11-01). NULL = not set.';

-- Checks (read before COMMIT)
-- C1: both columns exist, nullable, no default. Expect 2 rows, is_nullable = YES, column_default NULL.
SELECT column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'students'
  AND column_name IN ('school', 'final_exam_month')
ORDER BY column_name;

-- C2: existing rows untouched. Expect 0 and 0.
SELECT count(*) FILTER (WHERE school IS NOT NULL)           AS schools_set,
       count(*) FILTER (WHERE final_exam_month IS NOT NULL) AS exam_months_set
FROM public.students;

-- C3: the CHECK is in place and validated. Expect 1 row, convalidated = true.
SELECT conname, convalidated
FROM pg_constraint
WHERE conrelid = 'public.students'::regclass
  AND conname = 'students_final_exam_month_first_of_month_check';

COMMIT;
