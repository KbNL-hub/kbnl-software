-- 071_store_sale_rejection_stock_choice.sql
--
-- A rejected sale is void, but its bags do not always come back.
--
-- Migration 063 made every rejection release the sale's stock claim, on the
-- rule that a void sale cannot consume stock. That is right when the customer
-- returns the bags. It is wrong when the sale was a duplicate of a movement
-- already recorded elsewhere (a broker stop or truck load-out) and the bags
-- physically left the store. Rejecting the duplicate then put bags back on the
-- shelf that were never there -- the Uyo Supaset drift.
--
-- The rejection now has to say what happened to the bags:
--
--   goods_returned = true   bags came back, release the sale's stock claim
--   goods_returned = false  bags did not come back, keep the claim deducted
--   goods_returned = null   legacy rejection, restocked by the pre-071 rule
--
-- A sale therefore holds stock while it is live, and keeps holding it after a
-- rejection when the bags did not return:
--
--   holds stock  <=>  status <> 'Rejected'  OR  goods_returned = false
--
-- The trigger still owns every movement, so the sale row and the stock cannot
-- disagree. A resubmitted sale clears the answer, so rejecting it again has to
-- answer afresh rather than inherit a stale one.

ALTER TABLE public.store_sales
  ADD COLUMN IF NOT EXISTS goods_returned boolean;

COMMENT ON COLUMN public.store_sales.goods_returned IS
  'Rejection only: true when the rejected bags physically returned to the store (stock restored); false when they did not return (stock stays deducted); NULL on legacy rejected sales, which were restocked by the pre-071 rule.';

CREATE OR REPLACE FUNCTION public.store_sales_stock_sync()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_held_before boolean;
  v_held_after  boolean;
  v_product     text;
  v_delta       int;
  v_needed      int;
  v_available   int;
  v_row         record;
BEGIN
  -- Moving a sale between stores would split its claim across two shelves.
  IF OLD.store_name IS DISTINCT FROM NEW.store_name THEN
    RAISE EXCEPTION 'a sale cannot be moved between stores';
  END IF;

  -- A new rejection must state what happened to the bags. Defaulting either
  -- way is how stock drifted: the old rule always put them back, even when
  -- they had left. The finance API requires the answer too, but the trigger
  -- is the safety net for every other write path.
  IF OLD.status IS DISTINCT FROM 'Rejected'
     AND NEW.status = 'Rejected'
     AND NEW.goods_returned IS NULL THEN
    RAISE EXCEPTION 'goods_returned_required: state whether the rejected bags returned to the store';
  END IF;

  -- A live sale holds stock. A rejected sale holds it only when the bags did
  -- not come back. Legacy rejected rows have NULL and were already restocked
  -- by the pre-071 trigger, so they release their claim as before.
  v_held_before := (OLD.status IS DISTINCT FROM 'Rejected') OR (OLD.goods_returned IS FALSE);
  v_held_after  := (NEW.status IS DISTINCT FROM 'Rejected') OR (NEW.goods_returned IS FALSE);

  -- Nothing to do when neither the claim nor the basket changed. This is the
  -- path taken by posting a sale, stamping posted_by, denying a price and so
  -- on, so it has to stay cheap.
  IF v_held_before = v_held_after
     AND OLD.items IS NOT DISTINCT FROM NEW.items THEN
    RETURN NEW;
  END IF;

  -- Work out the net movement per product, then apply it in a deterministic
  -- product order so two sales touching the same store cannot deadlock.
  FOR v_row IN
    WITH old_items AS (
      SELECT item->>'product' AS product,
             SUM(COALESCE((item->>'quantity')::int, 0)) AS qty
      FROM jsonb_array_elements(COALESCE(OLD.items, '[]'::jsonb)) item
      GROUP BY 1
    ),
    new_items AS (
      SELECT item->>'product' AS product,
             SUM(COALESCE((item->>'quantity')::int, 0)) AS qty
      FROM jsonb_array_elements(COALESCE(NEW.items, '[]'::jsonb)) item
      GROUP BY 1
    ),
    merged AS (
      SELECT COALESCE(o.product, n.product) AS product,
             COALESCE(o.qty, 0) AS old_qty,
             COALESCE(n.qty, 0) AS new_qty
      FROM old_items o FULL OUTER JOIN new_items n ON o.product = n.product
    )
    SELECT product,
           CASE
             WHEN v_held_before AND v_held_after     THEN old_qty - new_qty
             WHEN v_held_before AND NOT v_held_after THEN old_qty
             WHEN NOT v_held_before AND v_held_after THEN -new_qty
             ELSE 0
           END AS delta
    FROM merged
    WHERE product IS NOT NULL
    ORDER BY product
  LOOP
    v_delta := v_row.delta;
    CONTINUE WHEN v_delta = 0;

    -- Taking more bags out than the shelf holds has to fail loudly, and it
    -- has to fail before anything is written.
    IF v_delta < 0 THEN
      SELECT balance INTO v_available
        FROM store_stock
        WHERE store_name = NEW.store_name AND product = v_row.product;
      v_needed := -v_delta;
      IF v_available IS NULL OR v_available < v_needed THEN
        RAISE EXCEPTION 'insufficient_stock: not enough % stock (have %, need %)',
          v_row.product, COALESCE(v_available, 0), v_needed;
      END IF;
    END IF;

    PERFORM adjust_store_stock(NEW.store_name, v_row.product, v_delta);
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_store_sales_stock_sync ON store_sales;
CREATE TRIGGER trg_store_sales_stock_sync
  BEFORE UPDATE ON store_sales
  FOR EACH ROW
  EXECUTE FUNCTION store_sales_stock_sync();

REVOKE ALL ON FUNCTION public.store_sales_stock_sync() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_sales_stock_sync() TO service_role;

-- ================================================================
-- update_store_sale: a resubmission clears the old rejection answer
-- ================================================================
-- The store officer's Edit & Resubmit flow puts a rejected sale back in the
-- queue. The answer belonged to the rejection being undone, so it must not
-- carry into a later rejection of the same sale.
CREATE OR REPLACE FUNCTION public.update_store_sale(
  p_sale_id uuid,
  p_sale    jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row       store_sales%ROWTYPE;
  v_new_items jsonb;
  v_item      jsonb;
  v_product   text;
  v_status    text;
BEGIN
  IF p_sale_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'sale_id_required');
  END IF;

  SELECT * INTO v_row FROM store_sales WHERE sale_id = p_sale_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'sale_not_found');
  END IF;

  -- This endpoint is the Edit & Resubmit flow: a rejected sale is corrected
  -- and put back into the queue. A sale that is still live is edited through
  -- the normal flow, so it must not be resubmitted from here.
  IF v_row.status IS DISTINCT FROM 'Rejected' THEN
    RETURN jsonb_build_object(
      'success', false, 'error', 'only_rejected_sales_can_be_resubmitted',
      'status', v_row.status
    );
  END IF;

  -- The resubmitted sale goes back into the queue as Pending (a broker sale
  -- awaiting confirmation) or Confirmed. Nothing else is a resubmission.
  v_status := p_sale->>'status';
  IF v_status IS NULL OR v_status NOT IN ('Pending', 'Confirmed') THEN
    RETURN jsonb_build_object(
      'success', false, 'error', 'invalid_status', 'status', v_status
    );
  END IF;

  v_new_items := p_sale->'items';
  IF v_new_items IS NULL OR jsonb_typeof(v_new_items) <> 'array' OR jsonb_array_length(v_new_items) = 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'items_required');
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(v_new_items) LOOP
    v_product := v_item->>'product';
    IF v_product IS NULL OR btrim(v_product) = '' THEN
      RETURN jsonb_build_object('success', false, 'error', 'product_required');
    END IF;
    IF COALESCE((v_item->>'quantity')::int, 0) <= 0 THEN
      RETURN jsonb_build_object(
        'success', false, 'error', 'invalid_quantity',
        'product', v_product
      );
    END IF;
  END LOOP;

  -- Optional columns are only overwritten when the key is actually present in
  -- the payload, so an omitted key leaves the column alone while an explicit
  -- null still clears it.
  --
  -- goods_returned is always cleared: it described the rejection being
  -- resubmitted and must not be inherited by a future rejection.
  --
  -- The trigger fires on this statement and applies the stock movement the
  -- change implies. If the shelf cannot cover it the statement is rejected
  -- and nothing is written.
  UPDATE store_sales SET
    items            = v_new_items,
    customer_name    = CASE WHEN p_sale ? 'customer_name' THEN p_sale->>'customer_name' ELSE v_row.customer_name END,
    payment_mode     = COALESCE(p_sale->>'payment_mode', v_row.payment_mode),
    delivery_mode    = COALESCE(p_sale->>'delivery_mode', v_row.delivery_mode),
    tricycle_id      = CASE WHEN p_sale ? 'tricycle_id' THEN nullif(p_sale->>'tricycle_id', '')::uuid ELSE v_row.tricycle_id END,
    truck_plate      = CASE WHEN p_sale ? 'truck_plate' THEN p_sale->>'truck_plate' ELSE v_row.truck_plate END,
    bank_name        = CASE WHEN p_sale ? 'bank_name' THEN p_sale->>'bank_name' ELSE v_row.bank_name END,
    depositor_name   = CASE WHEN p_sale ? 'depositor_name' THEN p_sale->>'depositor_name' ELSE v_row.depositor_name END,
    driver_name      = CASE WHEN p_sale ? 'driver_name' THEN p_sale->>'driver_name' ELSE v_row.driver_name END,
    sold_at          = COALESCE(nullif(p_sale->>'sold_at', '')::timestamptz, v_row.sold_at),
    status           = v_status,
    goods_returned   = NULL,
    rejection_reason = CASE WHEN p_sale ? 'rejection_reason' THEN p_sale->>'rejection_reason' ELSE v_row.rejection_reason END
  WHERE sale_id = p_sale_id
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'success', true,
    'sale_id', v_row.sale_id,
    'sale', to_jsonb(v_row)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_store_sale(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_store_sale(uuid, jsonb) TO service_role;
