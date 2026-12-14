-- 072_store_sale_rejection_effect_immutable.sql
--
-- The rejection answer decides whether a void sale still holds stock. Once
-- given, it must not be edited from a generic write: flipping it would move
-- stock with no recorded reason, which is the drift migration 071 exists to
-- stop. The basket is equally load bearing on a rejected-but-held sale, so it
-- is frozen too.
--
-- A resubmission goes back through Pending (071), where a later rejection
-- answers afresh. A genuinely wrong answer is corrected by an audited stock
-- adjustment (070), preserving who changed what and why.
--
-- Effective stock effect is what matters: a rejected sale holds stock only
-- when goods_returned is false. NULL (legacy) and true both release the
-- claim, so tightening a legacy NULL to true rewrites no stock movement and
-- stays allowed.

CREATE OR REPLACE FUNCTION public.store_sales_rejection_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF OLD.status = 'Rejected' AND NEW.status = 'Rejected' THEN
    IF (OLD.goods_returned IS FALSE) IS DISTINCT FROM (NEW.goods_returned IS FALSE) THEN
      RAISE EXCEPTION 'rejection_stock_effect_is_immutable: correct the stock with an audited adjustment';
    END IF;
    IF OLD.items IS DISTINCT FROM NEW.items THEN
      RAISE EXCEPTION 'rejected_sale_items_are_immutable: resubmit the sale to change it';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_store_sales_rejection_guard ON store_sales;
CREATE TRIGGER trg_store_sales_rejection_guard
  BEFORE UPDATE ON store_sales
  FOR EACH ROW
  EXECUTE FUNCTION store_sales_rejection_guard();

REVOKE ALL ON FUNCTION public.store_sales_rejection_guard() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_sales_rejection_guard() TO service_role;
