// [CUSTOM — Angkon's fork] Backup import / restore API (roadmap
// #9). Owner/admin only. Body: { data, dryRun } where data is the
// parsed backup sections (client parses JSON/CSV via logic.ts).
// Dry-run returns insert/skip/invalid counts and writes NOTHING.
// Real import only INSERTS missing contacts/products/orders
// (dedupe: phone / SKU+external id / external id+order number) —
// it never deletes and never overwrites existing rows, so running
// it twice is safe. Payments are restored only for newly inserted
// orders. Tags/templates/broadcasts/automations are exported for
// reference but not auto-restored (documented in the README).

import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import {
  normalizePhone,
  planContactImport,
  planOrderImport,
  planProductImport,
  stripSecrets,
  type BackupFile,
  type Row,
} from "@/features/backup-export/logic";

export const maxDuration = 60;

const num = (v: unknown, fallback = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};
const str = (v: unknown): string | null => {
  const s = String(v ?? "").trim();
  return s ? s : null;
};
const oneOf = (v: unknown, allowed: string[], fallback: string): string =>
  allowed.includes(String(v)) ? String(v) : fallback;

async function existingRows(
  table: string,
  accountId: string,
  columns: string,
): Promise<Row[]> {
  const { data, error } = await supabaseAdmin()
    .from(table)
    .select(columns)
    .eq("account_id", accountId)
    .limit(10000);
  if (error) {
    if (error.code === "42P01" || error.code === "PGRST205") return [];
    throw error;
  }
  return (data ?? []) as unknown as Row[];
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole("admin");
    const body = (await request.json().catch(() => ({}))) as {
      data?: BackupFile["data"];
      dryRun?: boolean;
    };
    const data = stripSecrets(body.data ?? {});
    const dryRun = body.dryRun !== false;
    const db = supabaseAdmin();

    const [existingContacts, existingProducts, existingOrders] =
      await Promise.all([
        existingRows("contacts", ctx.accountId, "id, phone"),
        existingRows(
          "products",
          ctx.accountId,
          "id, name, sku, external_source, external_id",
        ),
        existingRows(
          "orders",
          ctx.accountId,
          "id, order_number, external_source, external_id",
        ),
      ]);

    const contactPlan = planContactImport(
      data.contacts ?? [],
      existingContacts.map((c) => String(c.phone ?? "")),
    );
    const productPlan = planProductImport(data.products ?? [], existingProducts);
    const orderPlan = planOrderImport(data.orders ?? [], existingOrders);

    const summary = {
      contacts: {
        insert: contactPlan.insert.length,
        skipped: contactPlan.skipped,
        invalid: contactPlan.invalid,
      },
      products: {
        insert: productPlan.insert.length,
        skipped: productPlan.skipped,
        invalid: productPlan.invalid,
      },
      orders: {
        insert: orderPlan.insert.length,
        skipped: orderPlan.skipped,
        invalid: orderPlan.invalid,
      },
    };
    if (dryRun) return NextResponse.json({ dryRun: true, summary });

    // ---- contacts (insert missing only) ----
    const phoneToId = new Map<string, string>();
    for (const c of existingContacts) {
      const p = normalizePhone(c.phone);
      if (p) phoneToId.set(p, String(c.id));
    }
    for (const r of contactPlan.insert) {
      const { data: inserted, error } = await db
        .from("contacts")
        .insert({
          account_id: ctx.accountId,
          user_id: ctx.userId,
          phone: String(r.phone),
          name: str(r.name),
          email: str(r.email),
          company: str(r.company),
          avatar_url: str(r.avatar_url),
          marketing_opt_in: oneOf(
            r.marketing_opt_in,
            ["unknown", "opted_in", "opted_out"],
            "unknown",
          ),
        })
        .select("id")
        .single();
      if (error) throw error;
      phoneToId.set(normalizePhone(r.phone), String(inserted.id));
    }

    // ---- products ----
    for (const r of productPlan.insert) {
      const { error } = await db.from("products").insert({
        account_id: ctx.accountId,
        created_by: ctx.userId,
        name: String(r.name ?? "Product"),
        sku: str(r.sku),
        price: Math.max(0, num(r.price)),
        compare_at_price:
          r.compare_at_price === null || r.compare_at_price === undefined || r.compare_at_price === ""
            ? null
            : Math.max(0, num(r.compare_at_price)),
        currency: /^[A-Z]{3}$/.test(String(r.currency ?? ""))
          ? String(r.currency)
          : "USD",
        stock_quantity: Math.max(0, Math.round(num(r.stock_quantity))),
        low_stock_threshold: Math.max(0, Math.round(num(r.low_stock_threshold, 5))),
        category: str(r.category),
        image_url: str(r.image_url),
        product_url: str(r.product_url),
        description: str(r.description),
        is_active: r.is_active !== false && r.is_active !== "false",
        external_source: str(r.external_source),
        external_id: str(r.external_id),
      });
      if (error) throw error;
    }

    // ---- orders + items + payments (new orders only) ----
    const itemsByOldOrder = new Map<string, Row[]>();
    for (const item of data.order_items ?? []) {
      const key = String(item.order_id ?? "");
      itemsByOldOrder.set(key, [...(itemsByOldOrder.get(key) ?? []), item]);
    }
    const paymentsByOldOrder = new Map<string, Row[]>();
    for (const p of data.order_payments ?? []) {
      const key = String(p.order_id ?? "");
      paymentsByOldOrder.set(key, [...(paymentsByOldOrder.get(key) ?? []), p]);
    }

    let ordersInserted = 0;
    for (const r of orderPlan.insert) {
      const delivery = Math.max(0, num(r.delivery_charge));
      const discount = Math.max(0, num(r.discount));
      let subtotal = Math.max(0, num(r.subtotal));
      let total = Math.max(0, num(r.total));
      // DB CHECK: total = subtotal + delivery - discount.
      if (Math.abs(total - (subtotal + delivery - discount)) > 0.005) {
        subtotal = total - delivery + discount;
        if (subtotal < 0) {
          total = Math.max(0, subtotal + delivery - discount);
          subtotal = Math.max(0, subtotal);
        }
      }
      const phone = normalizePhone(r.customer_phone);
      const { data: inserted, error } = await db
        .from("orders")
        .insert({
          account_id: ctx.accountId,
          created_by: ctx.userId,
          contact_id: phone ? (phoneToId.get(phone) ?? null) : null,
          ...(str(r.order_number) ? { order_number: String(r.order_number) } : {}),
          status: oneOf(
            r.status,
            ["pending", "confirmed", "shipped", "delivered", "cancelled", "returned"],
            "pending",
          ),
          source: oneOf(
            r.source,
            ["manual", "whatsapp", "woocommerce", "website"],
            "manual",
          ),
          currency: /^[A-Z]{3}$/.test(String(r.currency ?? ""))
            ? String(r.currency)
            : "USD",
          subtotal,
          delivery_charge: delivery,
          discount,
          total,
          cod_amount: Math.max(0, num(r.cod_amount)),
          payment_method: oneOf(
            r.payment_method,
            ["cod", "duitnow", "bkash", "bank", "other"],
            "cod",
          ),
          payment_status: oneOf(
            r.payment_status,
            ["unpaid", "partial", "paid", "refunded"],
            "unpaid",
          ),
          customer_name: str(r.customer_name),
          customer_phone: str(r.customer_phone),
          customer_address: str(r.customer_address),
          note: str(r.note),
          external_source: str(r.external_source),
          external_id: str(r.external_id),
        })
        .select("id")
        .single();
      if (error) {
        // Duplicate order_number racing the plan — skip, never fail all.
        if (error.code === "23505") continue;
        throw error;
      }
      ordersInserted++;
      const newId = String(inserted.id);
      const oldId = String(r.id ?? "");
      const items = (itemsByOldOrder.get(oldId) ?? []).map((item) => {
        const qty = Math.max(1, Math.round(num(item.quantity, 1)));
        const unit = Math.max(0, num(item.unit_price));
        return {
          order_id: newId,
          product_name: String(item.product_name ?? "Item"),
          variant: str(item.variant),
          quantity: qty,
          unit_price: unit,
          line_total: Math.round(qty * unit * 100) / 100,
        };
      });
      if (items.length) {
        const { error: itemError } = await db.from("order_items").insert(items);
        if (itemError) throw itemError;
      }
      const payments = (paymentsByOldOrder.get(oldId) ?? [])
        .filter((p) => num(p.amount) > 0)
        .map((p) => ({
          account_id: ctx.accountId,
          order_id: newId,
          created_by: ctx.userId,
          kind: oneOf(p.kind, ["payment", "refund"], "payment"),
          amount: num(p.amount),
          method: oneOf(p.method, ["cod", "duitnow", "bkash", "bank", "other"], "other"),
          reference: str(p.reference),
          note: str(p.note),
          source: "manual",
          ...(str(p.paid_at) ? { paid_at: String(p.paid_at) } : {}),
        }));
      if (payments.length) {
        const { error: payError } = await db
          .from("order_payments")
          .insert(payments);
        if (payError && payError.code !== "42P01" && payError.code !== "PGRST205") {
          throw payError;
        }
      }
    }

    return NextResponse.json({
      dryRun: false,
      summary: {
        ...summary,
        orders: { ...summary.orders, insert: ordersInserted },
      },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
