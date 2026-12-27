// [CUSTOM — Angkon's fork] WooCommerce Sync (roadmap #2).
// Server-only DB writes for incoming WooCommerce order webhooks.
// Called by src/app/api/woocommerce/webhook/[accountId]/route.ts
// AFTER HMAC signature verification. Uses the service-role client
// (no user session exists on a webhook), so every query is
// explicitly scoped by accountId — same discipline as the public
// API (src/lib/auth/api-context.ts).

import type { SupabaseClient } from "@supabase/supabase-js";
import { findExistingContact } from "@/lib/contacts/dedupe";
// [CUSTOM EDIT] PWA push (Chatwoot-gap #6)
import { notifyAccountPush } from "@/features/pwa-push/server";
import { lineTotal } from "@/features/order-management/logic";
import {
  shouldApplyWooUpdate,
  type MappedWooOrder,
} from "./logic";
// [CUSTOM EDIT] Payment Status (roadmap #4): ledger reconcile —
// Woo updates must never clobber manual payment entries.
// [CUSTOM EDIT] Product Catalog (roadmap #7): catalog link for
// line items + order stock rule (Woo-sourced products are skipped
// by the RPC — Woo owns their stock, no double count).
import { lookupWooProductIds } from "@/features/product-catalog/sync";
import { applyOrderStockForStatus } from "@/features/product-catalog/stock";
import { isMissingProductColumn } from "@/features/product-catalog/logic";
// [CUSTOM EDIT] Ad Attribution: order touch + contact first-touch,
// graceful pre-migration 094.
import {
  applyFirstTouchToContact,
  ordersAttributionReady,
} from "@/features/ad-attribution/capture";
import { parseAttributionInput } from "@/features/ad-attribution/logic";
import {
  amountDue,
  derivePaidAt,
  isMissingPaymentsTable,
  netPaid,
  reconcileWooPayment,
  type OrderPayment,
} from "@/features/payment-status/logic";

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

// [CUSTOM EDIT] Payment Status (roadmap #4): payment fields are
// decided by the ledger reconcile, not copied blindly from Woo.
interface PaymentPlan {
  paymentStatus: string;
  codAmount: number;
  /** Net collected after the planned auto entry; null pre-merge
   *  (migration 078 pending — amount_paid column may not exist). */
  amountPaid: number | null;
  paidAt: string | null;
  entry: { kind: "payment" | "refund"; amount: number } | null;
}

function orderRow(
  accountId: string,
  contactId: string | null,
  mapped: MappedWooOrder,
  plan: PaymentPlan,
  // [CUSTOM EDIT] Ad Attribution: only touch the column once
  // migration 094 exists; never null out a stored touch on update.
  attributionReady = false,
  existingAttribution: unknown = null,
): Record<string, unknown> {
  const attribution =
    mapped.attribution ?? parseAttributionInput(existingAttribution);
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
    cod_amount: plan.codAmount,
    payment_method: mapped.payment_method,
    payment_status: plan.paymentStatus,
    // [CUSTOM EDIT] Payment Status (roadmap #4) cache columns,
    // only once migration 078 exists.
    ...(plan.amountPaid !== null
      ? { amount_paid: plan.amountPaid, paid_at: plan.paidAt }
      : {}),
    ...(attributionReady && attribution ? { attribution } : {}),
    customer_name: mapped.customer_name,
    customer_phone: mapped.customer_phone,
    customer_address: mapped.customer_address,
    note: mapped.note,
  };
}


// [CUSTOM EDIT] Payment Status (roadmap #4) helpers.

/** Ledger entries for an order, or null when migration 078 has not
 *  applied yet (pre-merge) — sync then behaves exactly as before. */
async function loadLedger(
  db: SupabaseClient,
  accountId: string,
  orderId: string | null,
): Promise<OrderPayment[] | null> {
  let query = db
    .from("order_payments")
    .select("*")
    .eq("account_id", accountId)
    .limit(orderId ? 1000 : 1);
  if (orderId) query = query.eq("order_id", orderId);
  const { data, error } = await query;
  if (error) {
    if (isMissingPaymentsTable(error)) return null;
    throw error;
  }
  if (!orderId) return []; // existence probe for a brand-new order
  return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
    ...(row as unknown as OrderPayment),
    amount: Number(row.amount) || 0,
  }));
}

function planPayment(
  mapped: MappedWooOrder,
  entries: OrderPayment[] | null,
): PaymentPlan {
  if (entries === null) {
    return {
      paymentStatus: mapped.payment_status,
      codAmount: mapped.cod_amount,
      amountPaid: null,
      paidAt: null,
      entry: null,
    };
  }
  const decision = reconcileWooPayment({
    wooStatus: mapped.payment_status,
    total: mapped.total,
    entries,
  });
  const entry =
    decision.action === "none"
      ? null
      : {
          kind:
            decision.action === "create_payment"
              ? ("payment" as const)
              : ("refund" as const),
          amount: decision.amount,
        };
  const after = entry
    ? [
        ...entries,
        {
          ...entry,
          paid_at: mapped.paid_at ?? new Date().toISOString(),
        } as OrderPayment,
      ]
    : entries;
  const net = Math.max(0, netPaid(after));
  return {
    paymentStatus: decision.status,
    // With money in the ledger, COD still to collect is what's due;
    // without entries, keep Woo's mapped COD amount.
    codAmount:
      entries.length || entry
        ? mapped.payment_method === "cod"
          ? amountDue(mapped.total, net)
          : 0
        : mapped.cod_amount,
    amountPaid: net,
    paidAt: derivePaidAt(
      { total: mapped.total, payment_status: decision.status },
      after,
    ),
    entry,
  };
}

/** Insert the planned auto entry (idempotent by reconcile design:
 *  a replay finds the ledger already settled and plans nothing). */
async function applyPaymentPlan(
  db: SupabaseClient,
  accountId: string,
  orderId: string,
  mapped: MappedWooOrder,
  plan: PaymentPlan,
): Promise<void> {
  if (!plan.entry) return;
  const { error } = await db.from("order_payments").insert({
    account_id: accountId,
    order_id: orderId,
    kind: plan.entry.kind,
    amount: plan.entry.amount,
    method: mapped.payment_method,
    reference: `WooCommerce order #${mapped.external_number}`,
    source: "woocommerce",
    paid_at: mapped.paid_at ?? new Date().toISOString(),
  });
  // Pre-merge race: table vanished between probe and insert — the
  // order itself synced fine; the next Woo update reconciles.
  if (error && !isMissingPaymentsTable(error)) throw error;
}

async function replaceItems(
  db: SupabaseClient,
  accountId: string,
  orderId: string,
  mapped: MappedWooOrder,
): Promise<void> {
  await db.from("order_items").delete().eq("order_id", orderId);
  if (!mapped.items.length) return;
  // [CUSTOM EDIT] Product Catalog (roadmap #7): link lines to
  // synced catalog products when they exist.
  const productIds = await lookupWooProductIds(
    db,
    accountId,
    mapped.items.map((i) => i.external_product_id ?? ""),
  );
  const rows = mapped.items.map((item) => ({
    order_id: orderId,
    product_name: item.product_name,
    variant: item.variant || null,
    quantity: item.quantity,
    unit_price: item.unit_price,
    line_total: lineTotal(item),
    product_id: item.external_product_id
      ? (productIds.get(item.external_product_id) ?? null)
      : null,
  }));
  const { error } = await db.from("order_items").insert(rows);
  if (error) {
    // Pre-merge: product_id column (080) not there yet — retry
    // without it so order sync keeps working in previews.
    if (!isMissingProductColumn(error)) throw error;
    const { error: retryError } = await db.from("order_items").insert(
      rows.map((row) => {
        const rest: Record<string, unknown> = { ...row };
        delete rest.product_id;
        return rest;
      }),
    );
    if (retryError) throw retryError;
  }
}

// [CUSTOM EDIT] Product Catalog (roadmap #7): stock flags for the
// idempotency check; empty pre-merge (columns absent).
async function loadStockFlags(
  db: SupabaseClient,
  orderId: string,
): Promise<{ stock_decremented_at: string | null; stock_restored_at: string | null }> {
  const { data, error } = await db
    .from("orders")
    .select("stock_decremented_at, stock_restored_at")
    .eq("id", orderId)
    .maybeSingle();
  if (error || !data) {
    return { stock_decremented_at: null, stock_restored_at: null };
  }
  return {
    stock_decremented_at: data.stock_decremented_at as string | null,
    stock_restored_at: data.stock_restored_at as string | null,
  };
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
  // [CUSTOM EDIT] Ad Attribution: contact first-touch (no-op
  // pre-094 or when a first touch is already stored).
  const attributionReady = await ordersAttributionReady(db, accountId);
  if (contactId && mapped.attribution) {
    await applyFirstTouchToContact(
      db,
      accountId,
      contactId,
      mapped.attribution,
    );
  }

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
    // [CUSTOM EDIT] Payment Status (roadmap #4)
    const plan = planPayment(
      mapped,
      await loadLedger(db, accountId, existing.id as string),
    );
    // [CUSTOM EDIT] Ad Attribution: keep stored touch if this
    // delivery carries no meta.
    let existingAttribution: unknown = null;
    if (attributionReady && !mapped.attribution) {
      const { data: attrRow } = await db
        .from("orders")
        .select("attribution")
        .eq("id", existing.id)
        .eq("account_id", accountId)
        .maybeSingle();
      existingAttribution = attrRow?.attribution ?? null;
    }
    const { error } = await db
      .from("orders")
      .update(
        orderRow(
          accountId,
          contactId,
          mapped,
          plan,
          attributionReady,
          existingAttribution,
        ),
      )
      .eq("id", existing.id)
      .eq("account_id", accountId);
    if (error) throw error;
    await applyPaymentPlan(db, accountId, existing.id as string, mapped, plan);
    await replaceItems(db, accountId, existing.id as string, mapped);
    // [CUSTOM EDIT] Product Catalog (roadmap #7)
    await applyOrderStockForStatus(
      db,
      existing.id as string,
      mapped.status,
      await loadStockFlags(db, existing.id as string),
    );
    return { orderId: existing.id as string, created: false, skippedStale: false };
  }

  // [CUSTOM EDIT] Payment Status (roadmap #4): probe ledger
  // existence so pre-merge inserts never touch amount_paid.
  const newPlan = planPayment(mapped, await loadLedger(db, accountId, null));

  const { data: inserted, error } = await db
    .from("orders")
    .insert(orderRow(accountId, contactId, mapped, newPlan, attributionReady))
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
    // [CUSTOM EDIT] Payment Status (roadmap #4): re-plan against
    // the raced row's real ledger before updating.
    const racedPlan = planPayment(
      mapped,
      await loadLedger(db, accountId, raced.id as string),
    );
    const { error: updateError } = await db
      .from("orders")
      .update(
        orderRow(accountId, contactId, mapped, racedPlan, attributionReady),
      )
      .eq("id", raced.id)
      .eq("account_id", accountId);
    if (updateError) throw updateError;
    await applyPaymentPlan(db, accountId, raced.id as string, mapped, racedPlan);
    await replaceItems(db, accountId, raced.id as string, mapped);
    await applyOrderStockForStatus(
      db,
      raced.id as string,
      mapped.status,
      await loadStockFlags(db, raced.id as string),
    );
    return { orderId: raced.id as string, created: false, skippedStale: false };
  }

  // [CUSTOM EDIT] Payment Status (roadmap #4)
  await applyPaymentPlan(db, accountId, inserted.id as string, mapped, newPlan);
  await replaceItems(db, accountId, inserted.id as string, mapped);
  await applyOrderStockForStatus(db, inserted.id as string, mapped.status, {});
  // [CUSTOM EDIT] PWA push: new WooCommerce order (fail-safe).
  void notifyAccountPush({
    accountId,
    event: "order",
    preview: mapped.customer_name
      ? `${mapped.customer_name} — ${mapped.currency} ${mapped.total}`
      : `${mapped.currency} ${mapped.total}`,
    url: `/orders?order=${inserted.id as string}`,
    tag: `wacrm-order-${inserted.id as string}`,
  });
  return { orderId: inserted.id as string, created: true, skippedStale: false };
}
