// [CUSTOM — Angkon's fork] WooCommerce Sync (roadmap #2).
// Server-only DB writes for incoming WooCommerce order webhooks.
// Called by src/app/api/woocommerce/webhook/[accountId]/route.ts
// AFTER HMAC signature verification. Uses the service-role client
// (no user session exists on a webhook), so every query is
// explicitly scoped by accountId — same discipline as the public
// API (src/lib/auth/api-context.ts).

import type { SupabaseClient } from "@supabase/supabase-js";
import { findExistingContact } from "@/lib/contacts/dedupe";
import { lineTotal } from "@/features/order-management/logic";
import {
  shouldApplyWooUpdate,
  type MappedWooOrder,
} from "./logic";

export interface WooSyncResult {
  orderId: string;
  created: boolean;
  skippedStale: boolean;
}

/**
 * Find-or-create the CRM contact for a Woo customer, matched by
 * normalized phone within the account (same dedupe as WhatsApp
 * inbound). contacts.user_id is NOT NULL, so new contacts are
 * owned by the integration creator (fallback: account owner).
 * Returns null when the order has no phone — the order snapshot
 * fields still carry name/phone/address.
 */
async function upsertContact(
  db: SupabaseClient,
  accountId: string,
  mapped: MappedWooOrder,
  ownerUserId: string | null,
): Promise<string | null> {
  if (!mapped.customer_phone) return null;

  const existing = await findExistingContact(
    db,
    accountId,
    mapped.customer_phone,
  );
  if (existing) {
    // Fill in a missing name/email, never overwrite staff edits.
    const patch: Record<string, string> = {};
    if (!existing.name && mapped.customer_name) patch.name = mapped.customer_name;
    if (!existing.email && mapped.customer_email) {
      patch.email = mapped.customer_email;
    }
    if (Object.keys(patch).length) {
      await db
        .from("contacts")
        .update(patch)
        .eq("id", existing.id)
        .eq("account_id", accountId);
    }
    return existing.id;
  }

  let userId = ownerUserId;
  if (!userId) {
    const { data: owner } = await db
      .from("profiles")
      .select("id")
      .eq("account_id", accountId)
      .eq("account_role", "owner")
      .limit(1)
      .maybeSingle();
    userId = (owner?.id as string | undefined) ?? null;
  }
  if (!userId) return null;

  const { data, error } = await db
    .from("contacts")
    .insert({
      user_id: userId,
      account_id: accountId,
      name: mapped.customer_name,
      phone: mapped.customer_phone,
      email: mapped.customer_email,
    })
    .select("id")
    .single();
  if (error || !data) {
    // Unique-violation race: another delivery created it first.
    const retry = await findExistingContact(
      db,
      accountId,
      mapped.customer_phone,
    );
    return retry?.id ?? null;
  }
  return data.id as string;
}

function orderRow(
  accountId: string,
  contactId: string | null,
  mapped: MappedWooOrder,
): Record<string, unknown> {
  return {
    account_id: accountId,
    contact_id: contactId,
    status: mapped.status,
    source: "woocommerce",
    external_source: "woocommerce",
    external_id: mapped.external_id,
    external_updated_at: mapped.external_updated_at,
    currency: mapped.currency,
    subtotal: mapped.subtotal,
    delivery_charge: mapped.delivery_charge,
    discount: mapped.discount,
    total: mapped.total,
    cod_amount: mapped.cod_amount,
    payment_method: mapped.payment_method,
    payment_status: mapped.payment_status,
    customer_name: mapped.customer_name,
    customer_phone: mapped.customer_phone,
    customer_address: mapped.customer_address,
    note: mapped.note,
  };
}

async function replaceItems(
  db: SupabaseClient,
  orderId: string,
  mapped: MappedWooOrder,
): Promise<void> {
  await db.from("order_items").delete().eq("order_id", orderId);
  if (!mapped.items.length) return;
  const { error } = await db.from("order_items").insert(
    mapped.items.map((item) => ({
      order_id: orderId,
      product_name: item.product_name,
      variant: item.variant || null,
      quantity: item.quantity,
      unit_price: item.unit_price,
      line_total: lineTotal(item),
    })),
  );
  if (error) throw error;
}

/**
 * Idempotent upsert of one WooCommerce order. The unique partial
 * index (account_id, external_source, external_id) from migration
 * 076 guarantees one CRM order per Woo order; replays update it,
 * stale (out-of-order) deliveries are skipped.
 */
export async function syncWooOrder(
  db: SupabaseClient,
  accountId: string,
  mapped: MappedWooOrder,
  ownerUserId: string | null,
): Promise<WooSyncResult> {
  const contactId = await upsertContact(db, accountId, mapped, ownerUserId);

  const { data: existing } = await db
    .from("orders")
    .select("id, external_updated_at")
    .eq("account_id", accountId)
    .eq("external_source", "woocommerce")
    .eq("external_id", mapped.external_id)
    .maybeSingle();

  if (existing) {
    if (
      !shouldApplyWooUpdate(
        existing.external_updated_at as string | null,
        mapped.external_updated_at,
      )
    ) {
      return { orderId: existing.id as string, created: false, skippedStale: true };
    }
    const { error } = await db
      .from("orders")
      .update(orderRow(accountId, contactId, mapped))
      .eq("id", existing.id)
      .eq("account_id", accountId);
    if (error) throw error;
    await replaceItems(db, existing.id as string, mapped);
    return { orderId: existing.id as string, created: false, skippedStale: false };
  }

  const { data: inserted, error } = await db
    .from("orders")
    .insert(orderRow(accountId, contactId, mapped))
    .select("id")
    .single();

  if (error || !inserted) {
    // Lost an insert race against a parallel delivery of the same
    // event: the row exists now — update it instead of failing,
    // so WooCommerce sees 200 and stops retrying.
    const { data: raced } = await db
      .from("orders")
      .select("id")
      .eq("account_id", accountId)
      .eq("external_source", "woocommerce")
      .eq("external_id", mapped.external_id)
      .maybeSingle();
    if (!raced) throw error ?? new Error("WooCommerce order insert failed");
    const { error: updateError } = await db
      .from("orders")
      .update(orderRow(accountId, contactId, mapped))
      .eq("id", raced.id)
      .eq("account_id", accountId);
    if (updateError) throw updateError;
    await replaceItems(db, raced.id as string, mapped);
    return { orderId: raced.id as string, created: false, skippedStale: false };
  }

  await replaceItems(db, inserted.id as string, mapped);
  return { orderId: inserted.id as string, created: true, skippedStale: false };
}
