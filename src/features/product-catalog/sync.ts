// [CUSTOM — Angkon's fork] Product Catalog (roadmap #7).
// Server-only DB writes for WooCommerce product webhooks. Called by
// src/app/api/woocommerce/webhook/[accountId]/route.ts AFTER HMAC
// verification, on the same secret as order sync (roadmap #2).
// WooCommerce is the source of truth for Woo-sourced products:
// fields and stock overwrite the CRM copy (stock changes are
// logged in the movement ledger as woo_sync). CRM-only products
// (external_source NULL) are never touched here.

import type { SupabaseClient } from "@supabase/supabase-js";
import { shouldApplyWooUpdate } from "@/features/woocommerce-sync/logic";
import {
  isMissingProductsTable,
  type MappedWooProduct,
  type WooProductTopic,
} from "./logic";

export interface WooProductSyncResult {
  productId: string | null;
  created: boolean;
  skippedStale: boolean;
  /** Migration 080 not applied yet — webhook should 503 to retry. */
  pendingMigration: boolean;
}

export async function syncWooProduct(
  db: SupabaseClient,
  accountId: string,
  mapped: MappedWooProduct,
  topic: WooProductTopic,
  ownerUserId: string | null,
): Promise<WooProductSyncResult> {
  const { data: existing, error: lookupError } = await db
    .from("products")
    .select("id, stock_quantity, external_updated_at, name, sku, price")
    .eq("account_id", accountId)
    .eq("external_source", "woocommerce")
    .eq("external_id", mapped.external_id)
    .maybeSingle();
  if (lookupError) {
    if (isMissingProductsTable(lookupError)) {
      return { productId: null, created: false, skippedStale: false, pendingMigration: true };
    }
    throw lookupError;
  }

  // Delete for a product we never synced: nothing to archive.
  if (!existing && topic === "product.deleted") {
    return { productId: null, created: false, skippedStale: false, pendingMigration: false };
  }

  if (
    existing &&
    topic !== "product.deleted" &&
    !shouldApplyWooUpdate(
      existing.external_updated_at as string | null,
      mapped.external_updated_at,
    )
  ) {
    return {
      productId: existing.id as string,
      created: false,
      skippedStale: true,
      pendingMigration: false,
    };
  }

  // Unmanaged Woo stock with stock_status=instock maps to -1:
  // keep whatever count the CRM already has (0 for a new product).
  const stock =
    mapped.stock_quantity >= 0
      ? mapped.stock_quantity
      : ((existing?.stock_quantity as number | undefined) ?? 0);

  const row: Record<string, unknown> = {
    account_id: accountId,
    // A bare delete payload may carry no name — keep the old one.
    name:
      topic === "product.deleted" && existing
        ? (existing.name as string)
        : mapped.name,
    sku: mapped.sku ?? (existing?.sku as string | null) ?? null,
    price:
      topic === "product.deleted" && existing
        ? Number(existing.price) || 0
        : mapped.price,
    compare_at_price: mapped.compare_at_price,
    currency: mapped.currency,
    stock_quantity: stock,
    category: mapped.category,
    image_url: mapped.image_url,
    product_url: mapped.product_url,
    description: mapped.description,
    is_active: mapped.is_active,
    external_source: "woocommerce",
    external_id: mapped.external_id,
    external_updated_at: mapped.external_updated_at,
  };

  let productId: string;
  let created = false;
  if (existing) {
    const { error } = await db
      .from("products")
      .update(row)
      .eq("id", existing.id)
      .eq("account_id", accountId);
    if (error) throw error;
    productId = existing.id as string;
  } else {
    const { data: inserted, error } = await db
      .from("products")
      .insert({ ...row, created_by: ownerUserId })
      .select("id")
      .single();
    if (error || !inserted) {
      // Insert race against a parallel delivery: update the winner.
      const { data: raced } = await db
        .from("products")
        .select("id")
        .eq("account_id", accountId)
        .eq("external_source", "woocommerce")
        .eq("external_id", mapped.external_id)
        .maybeSingle();
      if (!raced) throw error ?? new Error("WooCommerce product insert failed");
      const { error: updateError } = await db
        .from("products")
        .update(row)
        .eq("id", raced.id)
        .eq("account_id", accountId);
      if (updateError) throw updateError;
      productId = raced.id as string;
    } else {
      productId = inserted.id as string;
      created = true;
    }
  }

  // Log the stock overwrite (only real changes on existing rows).
  const previousStock = existing
    ? (existing.stock_quantity as number)
    : null;
  if (previousStock !== null && previousStock !== stock) {
    await db.from("product_stock_movements").insert({
      account_id: accountId,
      product_id: productId,
      kind: "woo_sync",
      delta: stock - previousStock,
      quantity_after: stock,
      note: `WooCommerce ${topic}`,
    });
  }

  return { productId, created, skippedStale: false, pendingMigration: false };
}

/**
 * Resolve Woo order line items to catalog products by external id,
 * so synced order items carry product_id (snapshot name/price are
 * still stored). Returns a map external_id -> product uuid; empty
 * pre-merge or when products were never synced.
 */
export async function lookupWooProductIds(
  db: SupabaseClient,
  accountId: string,
  externalIds: string[],
): Promise<Map<string, string>> {
  const ids = [...new Set(externalIds.filter(Boolean))];
  if (!ids.length) return new Map();
  const { data, error } = await db
    .from("products")
    .select("id, external_id")
    .eq("account_id", accountId)
    .eq("external_source", "woocommerce")
    .in("external_id", ids);
  if (error) {
    if (isMissingProductsTable(error)) return new Map();
    throw error;
  }
  return new Map(
    ((data ?? []) as { id: string; external_id: string }[]).map((r) => [
      r.external_id,
      r.id,
    ]),
  );
}
