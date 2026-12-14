-- 070_store_stock_adjustments.sql
--
-- Manual stock corrections must leave a trail.
--
-- Before this migration the admin "Edit Stock" screen wrote an absolute
-- balance straight to store_stock. That had two problems:
--   1. It overwrote whatever the balance was at that instant, so a sale
--      logged between the screen loading and Save could be silently erased.
--   2. Nothing recorded who changed the balance, from what, to what, or why.
--
-- This migration adds an append-only adjustment log and the only function
-- that may change a balance by hand. The function locks the stock row, writes
-- the new balance and records the before/after, reason and actor in the same
-- transaction. The generic store_stock write paths are blocked in the finance
-- API, so every manual movement goes through here.

CREATE TABLE IF NOT EXISTS public.store_stock_adjustments (
  adjustment_id    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_name       text NOT NULL,
  product          text NOT NULL,
  previous_balance int  NOT NULL,
  new_balance      int  NOT NULL,
  delta            int  NOT NULL,
  reason           text NOT NULL,
  adjusted_by      uuid,
  adjusted_by_name text,
  adjusted_by_role text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT store_stock_adjustments_reason_not_blank
    CHECK (btrim(reason) <> ''),
  CONSTRAINT store_stock_adjustments_balance_not_negative
    CHECK (previous_balance >= 0 AND new_balance >= 0),
  CONSTRAINT store_stock_adjustments_delta_matches_balances
    CHECK (delta = new_balance - previous_balance)
);

-- One balance per store and product. The adjustment function inserts a zero
-- row when a product is stocked for the first time, so the key has to be real.
-- Checked before adding: store_stock has no duplicate (store_name, product).
CREATE UNIQUE INDEX IF NOT EXISTS store_stock_store_product_key
  ON public.store_stock (store_name, product);

CREATE INDEX IF NOT EXISTS store_stock_adjustments_store_created_idx
  ON public.store_stock_adjustments (store_name, created_at DESC);

CREATE INDEX IF NOT EXISTS store_stock_adjustments_product_created_idx
  ON public.store_stock_adjustments (product, created_at DESC);

COMMENT ON TABLE public.store_stock_adjustments IS
  'Append-only record of every manual store stock adjustment: before, after, reason and actor.';

ALTER TABLE public.store_stock_adjustments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated users can read store stock adjustments"
  ON public.store_stock_adjustments;
CREATE POLICY "Authenticated users can read store stock adjustments"
  ON public.store_stock_adjustments
  FOR SELECT
  TO authenticated
  USING (true);

-- Reads are allowed through the policy above. Writes are only made by the
-- SECURITY DEFINER function below, never by a client.
REVOKE ALL ON public.store_stock_adjustments FROM anon, authenticated;
GRANT SELECT ON public.store_stock_adjustments TO authenticated;

-- ================================================================
-- adjust_store_stock_with_reason: one audited balance correction
-- ================================================================
CREATE OR REPLACE FUNCTION public.adjust_store_stock_with_reason(
  p_store       text,
  p_product     text,
  p_new_balance int,
  p_reason      text,
  p_actor       uuid,
  p_actor_name  text,
  p_actor_role  text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_previous      int;
  v_delta         int;
  v_adjustment_id uuid;
BEGIN
  IF p_store IS NULL OR btrim(p_store) = '' THEN
    RAISE EXCEPTION 'store_required';
  END IF;
  IF p_product IS NULL OR btrim(p_product) = '' THEN
    RAISE EXCEPTION 'product_required';
  END IF;
  IF p_new_balance IS NULL OR p_new_balance < 0 THEN
    RAISE EXCEPTION 'invalid_balance';
  END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    RAISE EXCEPTION 'reason_required';
  END IF;
  IF p_actor IS NULL THEN
    RAISE EXCEPTION 'actor_required';
  END IF;

  -- Lock the row so a sale, supply confirmation or second adjustment cannot
  -- change the balance between the read below and the write after it.
  SELECT balance INTO v_previous
    FROM store_stock
    WHERE store_name = p_store AND product = p_product
    FOR UPDATE;

  IF NOT FOUND THEN
    -- A product being stocked at a store for the first time starts at zero;
    -- the audited delta then takes it to the counted balance.
    INSERT INTO store_stock (store_name, product, balance, updated_at)
    VALUES (p_store, p_product, 0, now())
    ON CONFLICT (store_name, product) DO NOTHING;

    SELECT balance INTO v_previous
      FROM store_stock
      WHERE store_name = p_store AND product = p_product
      FOR UPDATE;
  END IF;

  v_delta := p_new_balance - v_previous;

  IF v_delta = 0 THEN
    RETURN jsonb_build_object(
      'success', true,
      'no_change', true,
      'product', p_product,
      'previous_balance', v_previous,
      'new_balance', p_new_balance,
      'delta', 0
    );
  END IF;

  UPDATE store_stock
     SET balance = p_new_balance,
         updated_at = now()
   WHERE store_name = p_store AND product = p_product;

  INSERT INTO store_stock_adjustments (
    store_name,
    product,
    previous_balance,
    new_balance,
    delta,
    reason,
    adjusted_by,
    adjusted_by_name,
    adjusted_by_role
  ) VALUES (
    p_store,
    p_product,
    v_previous,
    p_new_balance,
    v_delta,
    btrim(p_reason),
    p_actor,
    NULLIF(btrim(COALESCE(p_actor_name, '')), ''),
    p_actor_role
  )
  RETURNING adjustment_id INTO v_adjustment_id;

  RETURN jsonb_build_object(
    'success', true,
    'adjustment_id', v_adjustment_id,
    'product', p_product,
    'previous_balance', v_previous,
    'new_balance', p_new_balance,
    'delta', v_delta
  );
END;
$$;

-- ================================================================
-- adjust_store_stock_batch: one audited correction for several products
-- ================================================================
-- A physical count usually covers every product in the store. Processing the
-- lines in one transaction means a bad line cannot leave half the count
-- posted, and sorting by product gives every batch the same lock order.
CREATE OR REPLACE FUNCTION public.adjust_store_stock_batch(
  p_store       text,
  p_adjustments jsonb,
  p_reason      text,
  p_actor       uuid,
  p_actor_name  text,
  p_actor_role  text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item    jsonb;
  v_result  jsonb;
  v_results jsonb := '[]'::jsonb;
  v_products int;
  v_distinct int;
BEGIN
  IF p_adjustments IS NULL
     OR jsonb_typeof(p_adjustments) <> 'array'
     OR jsonb_array_length(p_adjustments) = 0 THEN
    RAISE EXCEPTION 'adjustments_required';
  END IF;

  SELECT count(*), count(DISTINCT btrim(value->>'product'))
    INTO v_products, v_distinct
    FROM jsonb_array_elements(p_adjustments);

  IF v_products <> v_distinct THEN
    RAISE EXCEPTION 'duplicate_product';
  END IF;

  FOR v_item IN
    SELECT value
      FROM jsonb_array_elements(p_adjustments)
     ORDER BY value->>'product'
  LOOP
    IF v_item->>'new_balance' IS NULL
       OR (v_item->>'new_balance') !~ '^[0-9]+$' THEN
      RAISE EXCEPTION 'invalid_balance';
    END IF;

    v_result := public.adjust_store_stock_with_reason(
      p_store,
      v_item->>'product',
      (v_item->>'new_balance')::int,
      p_reason,
      p_actor,
      p_actor_name,
      p_actor_role
    );

    v_results := v_results || jsonb_build_array(v_result);
  END LOOP;

  RETURN jsonb_build_object('success', true, 'adjustments', v_results);
END;
$$;

REVOKE ALL ON FUNCTION public.adjust_store_stock_with_reason(text, text, int, text, uuid, text, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.adjust_store_stock_batch(text, jsonb, text, uuid, text, text)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.adjust_store_stock_with_reason(text, text, int, text, uuid, text, text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.adjust_store_stock_batch(text, jsonb, text, uuid, text, text)
  TO service_role;
