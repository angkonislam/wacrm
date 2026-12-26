// [CUSTOM — Angkon's fork] Product Catalog (roadmap #7).
// Thin wrapper over the apply_order_stock RPC (migration 080),
// shared by the Orders UI (staff session, RLS) and the WooCommerce
// webhook (service role). Pre-merge (migration pending) it is a
// silent no-op so order status saves never break in previews.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { OrderStatus } from "@/features/order-management/logic";
import {
  isMissingProductColumn,
  isMissingProductsTable,
  stockActionForStatus,
  type OrderStockFlags,
} from "./logic";

/**
 * Apply the stock movement a status implies. Returns true when the
 * catalog handled it (applied or already applied / not needed),
 * false when migration 080 is still pending. Throws on real errors
 * so callers can surface them — the status itself is already saved
 * by then, and re-saving the same status retries safely (ledger
 * unique index = idempotent).
 */
export async function applyOrderStockForStatus(
  db: SupabaseClient,
  orderId: string,
  to: OrderStatus,
  flags: OrderStockFlags,
): Promise<boolean> {
  const action = stockActionForStatus(to, flags);
  if (!action) return true;
  const { error } = await db.rpc("apply_order_stock", {
    p_order_id: orderId,
    p_action: action,
  });
  if (error) {
    if (isMissingProductsTable(error) || isMissingProductColumn(error)) {
      return false;
    }
    throw error;
  }
  return true;
}
