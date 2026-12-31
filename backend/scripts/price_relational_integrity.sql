-- Run only after deploying a compatible backend. Do not delete legacy reports.
-- Inventory the unresolved references before enforcing final constraints.
SELECT p.supermarket, count(*) AS prices
FROM public.prices p LEFT JOIN public.supermarkets s ON s.id=p.supermarket_id
WHERE s.id IS NULL OR s.city_key IS NULL GROUP BY p.supermarket ORDER BY prices DESC;

SELECT p.barcode, count(*) AS prices
FROM public.prices p LEFT JOIN public.products pr ON pr.barcode=p.barcode
WHERE pr.barcode IS NULL GROUP BY p.barcode ORDER BY prices DESC;

-- Stage 1: only new barcode references are enforced; existing invalid ones
-- remain available for correction. Deferred to support atomic product + price creation.
BEGIN;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.prices'::regclass
                 AND conname='prices_barcode_fkey') THEN
    ALTER TABLE public.prices ADD CONSTRAINT prices_barcode_fkey
      FOREIGN KEY (barcode) REFERENCES public.products(barcode)
      DEFERRABLE INITIALLY DEFERRED NOT VALID;
  END IF;
END $$;
COMMIT;

-- Stage 2 (MANUAL, only after inventory returns no unresolved rows):
-- ALTER TABLE public.prices VALIDATE CONSTRAINT prices_barcode_fkey;
-- ALTER TABLE public.prices ALTER COLUMN barcode SET NOT NULL;
-- ALTER TABLE public.prices ALTER COLUMN supermarket_id SET NOT NULL;
-- ALTER TABLE public.supermarkets ALTER COLUMN city_key SET NOT NULL;
-- Do not drop snapshot columns until all application/report consumers have migrated.
