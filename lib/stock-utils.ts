export type TransactionEvent = {
  id: string
  kind: "sale" | "supply" | "adjustment"
  store_name: string
  /**
   * Sales and supplies are positive quantities. An adjustment carries its
   * signed delta, because it can add to or remove from the shelf.
   */
  total_quantity: number
  timestamp: string
  /**
   * Sales only. A rejected sale is void, but its bags do not always come
   * back. A rejection with goods_returned false still consumed stock.
   */
  status?: string
  /**
   * Sales only. Rejection only: true when the bags returned to the store and
   * the stock was restored; false when they did not return and the deduction
   * remains. Legacy rejected sales are null and were restocked by the old
   * rule.
   */
  goods_returned?: boolean | null
}

/**
 * Reconstructs the stock balance after each sale by walking the transaction
 * history forward from a computed initial balance.
 *
 * Initial balance per store =
 *   current_balance - total_supplies + total_sales - total_adjustments
 * Then we walk chronologically: supplies add, sales subtract, adjustments
 * apply their signed delta.
 *
 * Uses current total_quantity values (which reflect any edits) so the
 * final balance is consistent with the real current stock.
 *
 * Four rules keep the trail aligned with the real ledger:
 * - A rejected sale whose bags came back is excluded from the totals and from
 *   the running subtraction; its card shows the balance at that point, which
 *   is the amount on the shelf both before and after the void. Legacy rejected
 *   sales (goods_returned null) were restocked by the old rule, so they are
 *   excluded too.
 * - A rejected sale whose bags did not come back (goods_returned false) still
 *   consumed stock, so it counts as a sale and is subtracted at entry time.
 * - Manual stock adjustments are part of the ledger. Leaving them out would
 *   push the adjustment into the computed opening balance and make the whole
 *   trail wrong (a downward correction would show a negative opening).
 * - Callers must pass the sale's `created_at`, because that is the moment
 *   log_store_sale deducted the bags (a sale can be backdated via `sold_at`).
 *   Supplies likewise use `confirmed_at`, the moment the bags were credited.
 *   Ordering by `sold_at` mixes backdated sales in before the deliveries that
 *   funded them and produces negative balances that were never in the ledger.
 */
export function calculateStockBalances(
  events: TransactionEvent[],
  currentBalanceByStore: Map<string, number>
): Map<string, number> {
  const byStore = new Map<string, TransactionEvent[]>()

  for (const evt of events) {
    const arr = byStore.get(evt.store_name) || []
    arr.push(evt)
    byStore.set(evt.store_name, arr)
  }

  const result = new Map<string, number>()

  for (const [storeName, storeEvents] of byStore) {
    const currentBalance = currentBalanceByStore.get(storeName) ?? 0

    let totalSales = 0
    let totalSupplies = 0
    let totalAdjustments = 0
    for (const evt of storeEvents) {
      if (evt.kind === "sale") {
        if (evt.status !== "Rejected" || evt.goods_returned === false) {
          totalSales += evt.total_quantity
        }
      } else if (evt.kind === "supply") {
        totalSupplies += evt.total_quantity
      } else {
        totalAdjustments += evt.total_quantity
      }
    }

    const initialBalance = currentBalance - totalSupplies + totalSales - totalAdjustments

    const kindRank: Record<TransactionEvent["kind"], number> = {
      supply: 0,
      sale: 1,
      adjustment: 2,
    }

    storeEvents.sort((a, b) => {
      const timeDiff = new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
      if (timeDiff !== 0) return timeDiff
      // At the same instant, credit a delivery before a sale so a same-day
      // supply can cover a same-day sale. A manual adjustment is a correction
      // of the resulting balance, so it comes last.
      return kindRank[a.kind] - kindRank[b.kind]
    })

    let running = initialBalance
    for (const evt of storeEvents) {
      if (evt.kind === "supply") {
        running += evt.total_quantity
      } else if (evt.kind === "adjustment") {
        running += evt.total_quantity
        result.set(evt.id, running)
      } else if (evt.status === "Rejected" && evt.goods_returned !== false) {
        // The bags came back (or the legacy rule restored them), so the void
        // has no net effect on stock. Record the balance so the card shows
        // where the shelf stood when the sale was entered.
        result.set(evt.id, running)
      } else {
        running -= evt.total_quantity
        result.set(evt.id, running)
      }
    }
  }

  return result
}
