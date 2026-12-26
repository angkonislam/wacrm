// [CUSTOM — Angkon's fork] Product Catalog (roadmap feature #7).
// Pure logic + types: stock state, order-stock transition rules,
// copy-ready product message, CSV import/export, WooCommerce
// product payload mapping. No I/O — unit-tested in logic.test.ts.
// Schema: supabase/migrations/080_product_catalog.sql. Stock is
// applied atomically by the apply_order_stock /
// adjust_product_stock RPCs; this file decides WHEN.

import { roundMoney, type OrderStatus } from "@/features/order-management/logic";

export interface Product {
  id: string;
  account_id: string;
  name: string;
  sku: string | null;
  price: number;
  compare_at_price: number | null;
  currency: string;
  stock_quantity: number;
  low_stock_threshold: number;
  category: string | null;
  image_url: string | null;
  product_url: string | null;
  description: string | null;
  is_active: boolean;
  external_source: string | null;
  external_id: string | null;
  external_updated_at: string | null;
  last_stock_adjustment_note: string | null;
  last_stock_adjusted_at: string | null;
  created_at: string;
  updated_at: string;
}

export type StockState = "out" | "low" | "ok";

/**
 * Out of stock wins over low. Low = at/under the threshold (and
 * above 0); a threshold of 0 disables the low warning. Archived
 * products still report their state — the UI badges them separately.
 */
export function stockState(
  p: Pick<Product, "stock_quantity" | "low_stock_threshold">,
): StockState {
  if (p.stock_quantity <= 0) return "out";
  if (p.low_stock_threshold > 0 && p.stock_quantity <= p.low_stock_threshold) {
    return "low";
  }
  return "ok";
}

export function isLowStock(
  p: Pick<Product, "stock_quantity" | "low_stock_threshold">,
): boolean {
  return stockState(p) === "low";
}

export function isOutOfStock(
  p: Pick<Product, "stock_quantity" | "low_stock_threshold">,
): boolean {
  return stockState(p) === "out";
}

/** WooCommerce owns the stock of Woo-sourced products (see README). */
export function isWooProduct(
  p: Pick<Product, "external_source">,
): boolean {
  return p.external_source === "woocommerce";
}

// ----------------------------------------------------------------
// Order stock rules
//
// Decrement the first time an order reaches confirmed (or jumps
// straight to shipped/delivered, e.g. a Woo order arriving as
// completed). Pending orders hold no stock. Cancel/return restores
// exactly what was decremented. The flags (orders.stock_*_at) plus
// the ledger's unique index make both directions idempotent:
// replaying the same transition is a no-op.
// ----------------------------------------------------------------

export type StockAction = "decrement" | "restore" | null;

export interface OrderStockFlags {
  stock_decremented_at?: string | null;
  stock_restored_at?: string | null;
}

const DECREMENT_STATUSES: OrderStatus[] = ["confirmed", "shipped", "delivered"];
const RESTORE_STATUSES: OrderStatus[] = ["cancelled", "returned"];

export function stockActionForStatus(
  to: OrderStatus,
  flags: OrderStockFlags,
): StockAction {
  if (DECREMENT_STATUSES.includes(to)) {
    return flags.stock_decremented_at ? null : "decrement";
  }
  if (RESTORE_STATUSES.includes(to)) {
    return flags.stock_decremented_at && !flags.stock_restored_at
      ? "restore"
      : null;
  }
  return null; // pending: no stock held, nothing to do
}

/** True when a Supabase error means migration 080 has not applied. */
export function isMissingProductsTable(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: string; message?: string };
  if (e.code === "42P01" || e.code === "PGRST205") return true;
  const msg = (e.message ?? "").toLowerCase();
  return (
    (msg.includes("products") || msg.includes("product_stock_movements")) &&
    (msg.includes("does not exist") ||
      msg.includes("could not find the table") ||
      msg.includes("schema cache") ||
      msg.includes("could not find the function"))
  );
}

/** True when an error is the missing product_id / stock flag column. */
export function isMissingProductColumn(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: string; message?: string };
  if (e.code === "42703" || e.code === "PGRST204") return true;
  const msg = (e.message ?? "").toLowerCase();
  return (
    (msg.includes("product_id") ||
      msg.includes("stock_decremented_at") ||
      msg.includes("stock_restored_at")) &&
    (msg.includes("does not exist") || msg.includes("schema cache"))
  );
}

// ----------------------------------------------------------------
// Copy-ready product message (paste into WhatsApp manually —
// this feature never sends anything itself).
// ----------------------------------------------------------------

export function productMessage(
  p: Pick<
    Product,
    "name" | "sku" | "price" | "compare_at_price" | "image_url" | "product_url"
  >,
  formatPrice: (amount: number) => string,
): string {
  const lines = [p.name];
  if (p.sku) lines.push(`SKU: ${p.sku}`);
  const price = formatPrice(p.price);
  lines.push(
    p.compare_at_price && p.compare_at_price > p.price
      ? `Price: ${price} (was ${formatPrice(p.compare_at_price)})`
      : `Price: ${price}`,
  );
  if (p.product_url) lines.push(p.product_url);
  if (p.image_url) lines.push(p.image_url);
  return lines.join("\n");
}

// ----------------------------------------------------------------
// CSV import / export
// Columns: name,sku,price,compare_at_price,currency,
// stock_quantity,low_stock_threshold,category,image_url,
// product_url,description,is_active
// Import matches existing products by SKU (case-insensitive) and
// updates them; rows without a matching SKU are created.
// ----------------------------------------------------------------

export const PRODUCT_CSV_COLUMNS = [
  "name",
  "sku",
  "price",
  "compare_at_price",
  "currency",
  "stock_quantity",
  "low_stock_threshold",
  "category",
  "image_url",
  "product_url",
  "description",
  "is_active",
] as const;

export interface ProductCsvRow {
  name: string;
  sku: string | null;
  price: number;
  compare_at_price: number | null;
  currency: string;
  stock_quantity: number;
  low_stock_threshold: number;
  category: string | null;
  image_url: string | null;
  product_url: string | null;
  description: string | null;
  is_active: boolean;
}

/** Minimal RFC-4180 parser: quoted fields, "" escapes, CRLF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((c) => c.trim() !== "")) rows.push(row);
  return rows;
}

function csvCell(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function productsToCsv(
  products: Pick<
    Product,
    | "name"
    | "sku"
    | "price"
    | "compare_at_price"
    | "currency"
    | "stock_quantity"
    | "low_stock_threshold"
    | "category"
    | "image_url"
    | "product_url"
    | "description"
    | "is_active"
  >[],
): string {
  const lines = [PRODUCT_CSV_COLUMNS.join(",")];
  for (const p of products) {
    lines.push(
      [
        p.name,
        p.sku ?? "",
        String(roundMoney(p.price)),
        p.compare_at_price == null ? "" : String(roundMoney(p.compare_at_price)),
        p.currency,
        String(Math.trunc(p.stock_quantity)),
        String(Math.trunc(p.low_stock_threshold)),
        p.category ?? "",
        p.image_url ?? "",
        p.product_url ?? "",
        p.description ?? "",
        p.is_active ? "yes" : "no",
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return lines.join("\n") + "\n";
}

function parseBool(v: string, fallback: boolean): boolean {
  const s = v.trim().toLowerCase();
  if (["yes", "true", "1", "active"].includes(s)) return true;
  if (["no", "false", "0", "inactive", "archived"].includes(s)) return false;
  return fallback;
}

export interface ProductCsvParseResult {
  rows: ProductCsvRow[];
  /** 1-based CSV line numbers skipped (missing name etc.). */
  skippedLines: number[];
}

export function parseProductsCsv(
  text: string,
  defaultCurrency: string,
): ProductCsvParseResult {
  const table = parseCsv(text);
  if (table.length === 0) return { rows: [], skippedLines: [] };
  const header = table[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, "_"));
  const idx = (col: string) => header.indexOf(col);
  const rows: ProductCsvRow[] = [];
  const skippedLines: number[] = [];
  for (let r = 1; r < table.length; r++) {
    const cells = table[r];
    const get = (col: string) => {
      const i = idx(col);
      return i >= 0 ? (cells[i] ?? "").trim() : "";
    };
    const name = get("name");
    if (!name) {
      skippedLines.push(r + 1);
      continue;
    }
    const num = (col: string) => {
      const n = Number(get(col).replace(/[^0-9.\-]/g, ""));
      return Number.isFinite(n) ? n : 0;
    };
    const compare = get("compare_at_price");
    const currency = get("currency").toUpperCase();
    rows.push({
      name,
      sku: get("sku") || null,
      price: roundMoney(Math.max(0, num("price"))),
      compare_at_price: compare
        ? roundMoney(Math.max(0, num("compare_at_price")))
        : null,
      currency: /^[A-Z]{3}$/.test(currency) ? currency : defaultCurrency,
      stock_quantity: Math.max(0, Math.trunc(num("stock_quantity"))),
      low_stock_threshold: get("low_stock_threshold")
        ? Math.max(0, Math.trunc(num("low_stock_threshold")))
        : 5,
      category: get("category") || null,
      image_url: get("image_url") || null,
      product_url: get("product_url") || null,
      description: get("description") || null,
      is_active: parseBool(get("is_active"), true),
    });
  }
  return { rows, skippedLines };
}

// ----------------------------------------------------------------
// WooCommerce product webhook mapping (product.created /
// product.updated / product.deleted on the same signed webhook
// as orders — roadmap #2). Woo is the source of truth for these
// products: every field incl. stock overwrites the CRM copy.
// ----------------------------------------------------------------

export const WOO_PRODUCT_TOPICS = [
  "product.created",
  "product.updated",
  "product.deleted",
] as const;
export type WooProductTopic = (typeof WOO_PRODUCT_TOPICS)[number];

export function isWooProductTopic(
  topic: string | null,
): topic is WooProductTopic {
  return (
    topic === "product.created" ||
    topic === "product.updated" ||
    topic === "product.deleted"
  );
}

export interface MappedWooProduct {
  external_id: string;
  external_updated_at: string | null;
  name: string;
  sku: string | null;
  price: number;
  compare_at_price: number | null;
  currency: string;
  stock_quantity: number;
  category: string | null;
  image_url: string | null;
  product_url: string | null;
  description: string | null;
  is_active: boolean;
}

type Json = Record<string, unknown>;

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : v == null ? "" : String(v).trim();
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function wooDateIso(v: unknown): string | null {
  const raw = str(v);
  if (!raw) return null;
  const iso = new Date(
    raw.endsWith("Z") || raw.includes("+") ? raw : `${raw}Z`,
  ).toISOString();
  return Number.isNaN(Date.parse(iso)) ? null : iso;
}

/**
 * Map a WooCommerce product payload. `deleted` (or status trash)
 * maps to an archived product so order history keeps its link.
 * Returns null without a usable product id. Currency: product
 * payloads carry none, so the account default is passed in.
 */
export function mapWooProduct(
  payload: unknown,
  topic: WooProductTopic,
  currency: string,
): MappedWooProduct | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as Json;
  const externalId = str(p.id);
  if (!externalId) return null;

  const status = str(p.status).toLowerCase();
  const deleted = topic === "product.deleted" || status === "trash";
  const regular = roundMoney(Math.max(0, num(p.regular_price)));
  const sale = roundMoney(Math.max(0, num(p.sale_price)));
  const price = roundMoney(Math.max(0, num(p.price))) || sale || regular;

  const categories = Array.isArray(p.categories) ? p.categories : [];
  const firstCategory =
    categories.length && typeof categories[0] === "object"
      ? str((categories[0] as Json).name)
      : "";
  const images = Array.isArray(p.images) ? p.images : [];
  const firstImage =
    images.length && typeof images[0] === "object"
      ? str((images[0] as Json).src)
      : "";

  // Stock: managed products report stock_quantity; unmanaged ones
  // only stock_status — instock without a count keeps 0 here and
  // the sync layer preserves the CRM count (see sync.ts).
  const managed = p.manage_stock === true;
  const stockStatus = str(p.stock_status).toLowerCase();
  const stock = managed
    ? Math.max(0, Math.trunc(num(p.stock_quantity)))
    : stockStatus === "outofstock"
      ? 0
      : -1; // sentinel: unknown, keep existing CRM stock

  const description =
    stripHtml(str(p.short_description)) || stripHtml(str(p.description));

  return {
    external_id: externalId,
    external_updated_at:
      wooDateIso(p.date_modified_gmt) ?? wooDateIso(p.date_modified),
    name: str(p.name) || "Product",
    sku: str(p.sku) || null,
    price,
    compare_at_price: sale > 0 && regular > sale ? regular : null,
    currency: /^[A-Z]{3}$/.test(currency.toUpperCase())
      ? currency.toUpperCase()
      : "USD",
    stock_quantity: stock,
    category: firstCategory || null,
    image_url: firstImage || null,
    product_url: str(p.permalink) || null,
    description: description || null,
    is_active: !deleted && status !== "draft" && status !== "private",
  };
}
