-- 068_payee_payment_details.sql
-- Payment details a parent should use when the agency collects the fee.
-- Used by the Remind message for agency-collected students.
--   payment_company   e.g. 'Lumina Impact Pte Ltd'
--   payment_uen       e.g. '202514215G'
--   The reference is not stored: it is always "<student name> <Month YYYY>".
BEGIN;

DO $$
BEGIN
  IF to_regclass('public.payees') IS NULL THEN
    RAISE EXCEPTION 'payees is missing. Stop and investigate.';
  END IF;
END $$;

ALTER TABLE public.payees
  ADD COLUMN IF NOT EXISTS payment_company text,
  ADD COLUMN IF NOT EXISTS payment_uen text;

COMMENT ON COLUMN public.payees.payment_company IS
  'Company name parents pay when this payee collects the fee (shown in the Remind message). NULL = no payment block, the message just says to pay the agency.';
COMMENT ON COLUMN public.payees.payment_uen IS
  'UEN of payment_company, shown in the Remind message.';

-- Hanyong's Lumina payee only; every other payee (and other tutors) stays NULL.
UPDATE public.payees
SET payment_company = 'Lumina Impact Pte Ltd',
    payment_uen     = '202514215G'
WHERE tutor_id = 'e104f920-3926-49f9-b8c5-a63e8103313e'
  AND name = 'Lumina'
  AND payment_company IS NULL
  AND payment_uen IS NULL;

-- Must be exactly 1 filled payee, and it must be Hanyong's Lumina; otherwise undo everything.
DO $$
DECLARE v_filled integer; v_lumina integer;
BEGIN
  SELECT count(*) INTO v_filled FROM public.payees WHERE payment_company IS NOT NULL;
  SELECT count(*) INTO v_lumina FROM public.payees
   WHERE tutor_id = 'e104f920-3926-49f9-b8c5-a63e8103313e' AND name = 'Lumina'
     AND payment_company = 'Lumina Impact Pte Ltd' AND payment_uen = '202514215G';
  IF v_filled <> 1 OR v_lumina <> 1 THEN
    RAISE EXCEPTION 'Expected only Lumina to be filled (filled=%, lumina=%). Rolled back.', v_filled, v_lumina;
  END IF;
END $$;

COMMIT;
