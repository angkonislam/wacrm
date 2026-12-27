// [CUSTOM — Angkon's fork] AI Sales Agent (feature 6 of 8,
// 2026-12-27; registry row 28). Pure logic: settings/defaults,
// off-by-default gates, catalog-grounded prompt building, model
// output parsing + guardrails, handover triggers, order
// extraction validation. No I/O — unit-tested in logic.test.ts.
// Server orchestration lives in ./server.ts, the provider call
// in ./provider.ts. Schema: supabase/migrations/092_ai_sales_agent.sql.
//
// SAFETY POSTURE (the whole point of this feature):
//   * OFF at every level by default — account toggle off, every
//     per-channel toggle off, mode defaults to draft (human sends).
//   * Auto-send needs ALL of: account on + channel on + mode=auto
//     + provider key configured (env only) + conversation not
//     paused + inside the channel reply window + not opted out.
//   * The model only ever sees THIS account's active catalog +
//     the shop rules the admin wrote + this one conversation.
//     Prices/stock/discounts it cannot ground are rejected by
//     deterministic guardrails below, not just by the prompt.

export const AI_CHANNELS = [
  "whatsapp",
  "facebook",
  "instagram",
  "tiktok",
  "website",
] as const;
export type AiChannel = (typeof AI_CHANNELS)[number];

export type AiMode = "draft" | "auto";
export type AiLanguage = "auto" | "bn" | "en" | "banglish";

export interface AiAgentSettings {
  enabled: boolean;
  mode: AiMode;
  channels: Record<AiChannel, boolean>;
  shopRules: string;
  handoverKeywords: string[];
  language: AiLanguage;
  /** Admin-set model override; null = AI_AGENT_MODEL env / default. */
  model: string | null;
  /** Admin-set OpenAI-compatible base URL; null = env / default.
   *  The API KEY is never stored here — env only. */
  baseUrl: string | null;
  /** Only shared with customers when the admin configured it. */
  paymentLink: string | null;
  /** Deterministic delivery charge used in AI order totals. */
  deliveryCharge: number;
  maxTurnsPerDay: number;
  cooldownSeconds: number;
  /** Minutes after a handover before AI may resume by itself.
   *  0 = never auto-resume (staff taps Resume). */
  takeoverMinutes: number;
}

export const DEFAULT_HANDOVER_KEYWORDS = [
  // Asking for a human (EN / Bangla / Banglish)
  "human",
  "agent",
  "real person",
  "manager",
  "মানুষ",
  "এজেন্ট",
  "ম্যানেজার",
  "manush",
  "kotha bolte chai",
  // Complaint / refund / anger
  "refund",
  "complaint",
  "angry",
  "fraud",
  "scam",
  "cheat",
  "রিফান্ড",
  "অভিযোগ",
  "প্রতারণা",
  "টাকা ফেরত",
  "taka ferot",
  "baje",
  "kharap service",
];

/** Everything OFF. A missing settings row means exactly this. */
export const DEFAULT_SETTINGS: AiAgentSettings = {
  enabled: false,
  mode: "draft",
  channels: {
    whatsapp: false,
    facebook: false,
    instagram: false,
    tiktok: false,
    website: false,
  },
  shopRules: "",
  handoverKeywords: [...DEFAULT_HANDOVER_KEYWORDS],
  language: "auto",
  model: null,
  baseUrl: null,
  paymentLink: null,
  deliveryCharge: 0,
  maxTurnsPerDay: 20,
  cooldownSeconds: 20,
  takeoverMinutes: 0,
};

function asBool(v: unknown): boolean {
  return v === true;
}
function asNum(v: unknown, fallback: number, min: number, max: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}
function asText(v: unknown, max: number): string {
  return typeof v === "string" ? v.slice(0, max) : "";
}
function asNullableText(v: unknown, max: number): string | null {
  const s = asText(v, max).trim();
  return s ? s : null;
}

/** Coerce a DB row / API body into safe settings. Unknown or
 *  missing fields fall back to the OFF defaults — never to on. */
export function sanitizeSettings(raw: unknown): AiAgentSettings {
  const r = (raw ?? {}) as Record<string, unknown>;
  const channelsRaw = (r.channels ?? {}) as Record<string, unknown>;
  const keywordsRaw = r.handoverKeywords ?? r.handover_keywords;
  const keywords = Array.isArray(keywordsRaw)
    ? keywordsRaw
        .filter((k): k is string => typeof k === "string")
        .map((k) => k.trim().slice(0, 60))
        .filter(Boolean)
        .slice(0, 100)
    : [...DEFAULT_HANDOVER_KEYWORDS];
  const language: AiLanguage =
    r.language === "bn" || r.language === "en" || r.language === "banglish"
      ? r.language
      : "auto";
  return {
    enabled: asBool(r.enabled),
    mode: r.mode === "auto" ? "auto" : "draft",
    channels: {
      whatsapp: asBool(channelsRaw.whatsapp ?? r.channel_whatsapp),
      facebook: asBool(channelsRaw.facebook ?? r.channel_facebook),
      instagram: asBool(channelsRaw.instagram ?? r.channel_instagram),
      tiktok: asBool(channelsRaw.tiktok ?? r.channel_tiktok),
      website: asBool(channelsRaw.website ?? r.channel_website),
    },
    shopRules: asText(r.shopRules ?? r.shop_rules, 4000),
    handoverKeywords: keywords,
    language,
    model: asNullableText(r.model, 120),
    baseUrl: asNullableText(r.baseUrl ?? r.base_url, 300),
    paymentLink: asNullableText(r.paymentLink ?? r.payment_link, 500),
    deliveryCharge: asNum(r.deliveryCharge ?? r.delivery_charge, 0, 0, 100000),
    maxTurnsPerDay: Math.round(
      asNum(r.maxTurnsPerDay ?? r.max_turns_per_day, 20, 1, 500),
    ),
    cooldownSeconds: Math.round(
      asNum(r.cooldownSeconds ?? r.cooldown_seconds, 20, 0, 3600),
    ),
    takeoverMinutes: Math.round(
      asNum(r.takeoverMinutes ?? r.takeover_minutes, 0, 0, 10080),
    ),
  };
}

export interface GateInput {
  settings: AiAgentSettings;
  channel: AiChannel;
  keyConfigured: boolean;
  aiPaused: boolean;
  optedOut: boolean;
  withinWindow: boolean;
  senderType: string;
}

/**
 * The auto-send gate. Every condition must hold; any single
 * failure means the AI must NOT send. Draft generation is a
 * separate, weaker gate (see canGenerateDraft) because a human
 * reviews and sends.
 */
export function canAutoSend(g: GateInput): { ok: boolean; reason: string } {
  if (!g.settings.enabled) return { ok: false, reason: "account_disabled" };
  if (!g.settings.channels[g.channel])
    return { ok: false, reason: "channel_disabled" };
  if (g.settings.mode !== "auto") return { ok: false, reason: "draft_mode" };
  if (!g.keyConfigured) return { ok: false, reason: "no_provider_key" };
  if (g.aiPaused) return { ok: false, reason: "ai_paused" };
  if (g.optedOut) return { ok: false, reason: "opted_out" };
  if (!g.withinWindow) return { ok: false, reason: "outside_window" };
  if (g.senderType !== "customer") return { ok: false, reason: "not_customer" };
  return { ok: true, reason: "ok" };
}

/**
 * Manual draft generation (staff clicked, or inbound arrived in
 * draft mode). Available even when auto-send is off — but the
 * account toggle is still the master switch and a provider key
 * is still required. Channel toggles gate AUTO-send per channel;
 * a staff-requested draft is allowed on any channel once the
 * account toggle is on.
 */
export function canGenerateDraft(g: {
  settings: AiAgentSettings;
  keyConfigured: boolean;
}): { ok: boolean; reason: string } {
  if (!g.settings.enabled) return { ok: false, reason: "account_disabled" };
  if (!g.keyConfigured) return { ok: false, reason: "no_provider_key" };
  return { ok: true, reason: "ok" };
}

/** Reply windows: WhatsApp/FB/IG 24h, TikTok 48h, website none. */
export function replyWindowMs(channel: AiChannel): number | null {
  if (channel === "website") return null;
  if (channel === "tiktok") return 48 * 60 * 60 * 1000;
  return 24 * 60 * 60 * 1000;
}

export function isWithinAiWindow(
  channel: AiChannel,
  lastCustomerMessageAt: string | null,
  now: Date = new Date(),
): boolean {
  const window = replyWindowMs(channel);
  if (window === null) return true;
  if (!lastCustomerMessageAt) return false;
  const last = new Date(lastCustomerMessageAt).getTime();
  if (Number.isNaN(last)) return false;
  return now.getTime() - last <= window;
}

// ----------------------------------------------------------------
// Catalog grounding
// ----------------------------------------------------------------

export interface CatalogProduct {
  id: string;
  name: string;
  sku: string | null;
  price: number;
  compare_at_price?: number | null;
  currency: string;
  stock_quantity: number;
  category: string | null;
  description: string | null;
  product_url?: string | null;
}

export const MAX_CATALOG_IN_PROMPT = 100;

/**
 * Build the system prompt from ONLY: hard guardrails + admin
 * shop rules + this account's active catalog. No other customer
 * data, no other account data, nothing invented. Product fields
 * are exactly name/SKU/price/stock/category/description.
 */
export function buildSystemPrompt(args: {
  settings: AiAgentSettings;
  products: CatalogProduct[];
  channel: AiChannel;
}): string {
  const { settings, channel } = args;
  const products = args.products.slice(0, MAX_CATALOG_IN_PROMPT);
  const catalogLines = products.map((p) => {
    const parts = [
      `id=${p.id}`,
      `name=${JSON.stringify(p.name)}`,
      p.sku ? `sku=${JSON.stringify(p.sku)}` : null,
      `price=${Number(p.price).toFixed(2)} ${p.currency}`,
      `stock=${p.stock_quantity}`,
      p.category ? `category=${JSON.stringify(p.category)}` : null,
      p.description
        ? `description=${JSON.stringify(p.description.slice(0, 300))}`
        : null,
    ].filter(Boolean);
    return `- ${parts.join(" | ")}`;
  });
  const languageRule =
    settings.language === "bn"
      ? "Reply in Bangla script."
      : settings.language === "en"
        ? "Reply in English."
        : settings.language === "banglish"
          ? "Reply in Banglish (Bangla written in English letters), like the customer."
          : "Mirror the customer's language: Bangla script, English, or Banglish (Bangla in English letters) — match whichever they used.";
  return [
    "You are the sales assistant for one shop, replying to a customer in chat.",
    `Channel: ${channel}.`,
    languageRule,
    "",
    "HARD RULES — never break these:",
    "1. ONLY use the product catalog below for product names, prices and stock. Never invent a price, stock level, discount, offer, delivery time or product that is not listed.",
    "2. If you do not know, or the catalog does not contain the answer, say you will check and set action=\"handover\". Do not guess.",
    "3. Never mention other customers, their orders, phone numbers or addresses. You have no access to them.",
    settings.paymentLink
      ? `4. The ONLY payment link you may share is: ${settings.paymentLink} — share it only when the customer is ready to pay.`
      : "4. Never share any payment link or bank/mobile-banking number. Payment is arranged by staff / cash on delivery unless shop rules say otherwise.",
    "5. Price negotiation beyond the shop rules, complaints, refunds, anger, or a request for a human = action=\"handover\".",
    "6. Keep replies short and helpful, like a shop staff member on chat. No markdown tables.",
    "",
    "ORDER TAKING:",
    "- Collect: customer name, phone number, full delivery address, and items (product + quantity) from the catalog only.",
    "- When you have all of them, summarise the order (items, quantities, prices from catalog, delivery charge from shop rules, total) and ask the customer to confirm. Set action=\"confirm_order\" and include the order object with customer_confirmed=false.",
    "- ONLY after the customer explicitly confirms that summary in a later message, set action=\"create_order\" with customer_confirmed=true and the same order object.",
    "- If anything is missing or unclear, ask for it (action=\"collect_order\"). Never create an order you are unsure about — hand over instead.",
    "",
    "OUTPUT FORMAT: reply with ONE JSON object only, no other text:",
    '{"reply":"text to send the customer","action":"reply|collect_order|confirm_order|create_order|handover","confidence":0.0-1.0,"handover_reason":"short reason or null","order":{"customer_name":null,"customer_phone":null,"customer_address":null,"customer_confirmed":false,"items":[{"product_id":"catalog id","quantity":1}]}}',
    "Set confidence low (<0.5) whenever you are unsure — a human will take over.",
    "",
    "SHOP RULES (written by the shop admin — follow exactly):",
    settings.shopRules.trim() ||
      "(none written yet — do not invent delivery charges, COD policy or opening hours; hand over if asked)",
    settings.deliveryCharge > 0
      ? `Delivery charge: ${settings.deliveryCharge} (same currency as the products).`
      : "Delivery charge: not configured — do not quote one; hand over if asked.",
    "",
    `PRODUCT CATALOG (${products.length} active products — the only products that exist):`,
    catalogLines.length ? catalogLines.join("\n") : "(catalog is empty — hand over any product question)",
  ].join("\n");
}

// ----------------------------------------------------------------
// Model output parsing + guardrails
// ----------------------------------------------------------------

export type AiAction =
  | "reply"
  | "collect_order"
  | "confirm_order"
  | "create_order"
  | "handover";

export interface ExtractedOrderItem {
  product_id?: string | null;
  sku?: string | null;
  name?: string | null;
  quantity: number;
}
export interface ExtractedOrder {
  customer_name: string | null;
  customer_phone: string | null;
  customer_address: string | null;
  customer_confirmed: boolean;
  items: ExtractedOrderItem[];
}
export interface ParsedAiReply {
  reply: string;
  action: AiAction;
  confidence: number;
  handoverReason: string | null;
  order: ExtractedOrder | null;
}

const ACTIONS: AiAction[] = [
  "reply",
  "collect_order",
  "confirm_order",
  "create_order",
  "handover",
];

/**
 * Parse the model's JSON. Anything unparseable, empty or
 * malformed becomes a handover with no reply — fail-safe, never
 * send raw model text that skipped the contract.
 */
export function parseAiReply(raw: string): ParsedAiReply {
  const fail: ParsedAiReply = {
    reply: "",
    action: "handover",
    confidence: 0,
    handoverReason: "unparseable_model_output",
    order: null,
  };
  if (!raw || typeof raw !== "string") return fail;
  const cleaned = raw.replace(/```(?:json)?/gi, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) return fail;
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return fail;
  }
  const reply = asText(obj.reply, 2000).trim();
  const action = ACTIONS.includes(obj.action as AiAction)
    ? (obj.action as AiAction)
    : "handover";
  const confidence = asNum(obj.confidence, 0, 0, 1);
  let order: ExtractedOrder | null = null;
  if (obj.order && typeof obj.order === "object") {
    const o = obj.order as Record<string, unknown>;
    const itemsRaw = Array.isArray(o.items) ? o.items : [];
    order = {
      customer_name: asNullableText(o.customer_name, 120),
      customer_phone: asNullableText(o.customer_phone, 40),
      customer_address: asNullableText(o.customer_address, 500),
      customer_confirmed: o.customer_confirmed === true,
      items: itemsRaw.slice(0, 20).map((it) => {
        const i = (it ?? {}) as Record<string, unknown>;
        return {
          product_id: asNullableText(i.product_id, 80),
          sku: asNullableText(i.sku, 80),
          name: asNullableText(i.name, 200),
          quantity: Math.round(asNum(i.quantity, 1, 1, 99)),
        };
      }),
    };
  }
  if (!reply && action !== "handover") return fail;
  return {
    reply,
    action,
    confidence,
    handoverReason: asNullableText(obj.handover_reason, 200),
    order,
  };
}

const CURRENCY_AMOUNT =
  /(?:RM|MYR|BDT|Tk\.?|৳|\$|USD)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)|([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(?:RM|MYR|BDT|Tk\.?|৳|taka|টাকা|ringgit)/gi;
const URL_RE = /https?:\/\/[^\s)]+/gi;

/**
 * Deterministic post-check on the reply text:
 *  - every currency amount mentioned must be a catalog price /
 *    compare-at price / configured delivery charge / a total we
 *    computed ourselves (allowedAmounts). An invented price
 *    fails the whole reply.
 *  - every URL must be the configured payment link or a catalog
 *    product URL. Any other link fails.
 * Returns a failure reason or null when clean.
 */
export function guardrailViolation(args: {
  reply: string;
  products: CatalogProduct[];
  settings: AiAgentSettings;
  allowedAmounts?: number[];
}): string | null {
  const allowed = new Set<string>();
  const add = (n: number) => {
    if (Number.isFinite(n)) allowed.add(n.toFixed(2));
  };
  for (const p of args.products) {
    add(Number(p.price));
    if (p.compare_at_price != null) add(Number(p.compare_at_price));
    // Common quantity multiples of a catalog price are grounded.
    for (let q = 2; q <= 10; q++) add(Number(p.price) * q);
    if (args.settings.deliveryCharge > 0) {
      add(Number(p.price) + args.settings.deliveryCharge);
    }
  }
  if (args.settings.deliveryCharge > 0) add(args.settings.deliveryCharge);
  for (const n of args.allowedAmounts ?? []) add(n);

  for (const m of args.reply.matchAll(CURRENCY_AMOUNT)) {
    const raw = (m[1] ?? m[2] ?? "").replace(/,/g, "");
    const amount = Number(raw);
    if (Number.isFinite(amount) && amount > 0 && !allowed.has(amount.toFixed(2))) {
      return `invented_amount:${amount.toFixed(2)}`;
    }
  }
  const allowedUrls = new Set<string>();
  if (args.settings.paymentLink) allowedUrls.add(args.settings.paymentLink);
  for (const p of args.products) {
    if (p.product_url) allowedUrls.add(p.product_url);
  }
  for (const m of args.reply.matchAll(URL_RE)) {
    const url = m[0].replace(/[.,;]+$/, "");
    if (!allowedUrls.has(url)) return "unconfigured_link";
  }
  return null;
}

// ----------------------------------------------------------------
// Handover triggers (deterministic, before any provider call)
// ----------------------------------------------------------------

export function detectHandoverTrigger(
  text: string,
  keywords: string[],
): string | null {
  const hay = ` ${text.toLowerCase()} `;
  for (const kw of keywords) {
    const needle = kw.trim().toLowerCase();
    if (!needle) continue;
    // Whole-word-ish match for latin keywords so "agent" does not
    // fire inside another word; substring for Bangla script.
    if (/^[a-z0-9 ]+$/.test(needle)) {
      const re = new RegExp(
        `(^|[^a-z0-9])${needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`,
      );
      if (re.test(hay)) return needle;
    } else if (hay.includes(needle)) {
      return needle;
    }
  }
  return null;
}

const CONFIRM_RE =
  /^(yes|yeah|yep|ok|okay|confirm|confirmed|done|হ্যাঁ|হ্যা|ঠিক আছে|কনফার্ম|অর্ডার করুন|hae|hya|thik ache|confirm koren|order koren|ji|জি)[\s.!]*$/i;

export function isExplicitConfirmation(text: string): boolean {
  return CONFIRM_RE.test(text.trim());
}

// ----------------------------------------------------------------
// Order validation (server-side, catalog is the only truth)
// ----------------------------------------------------------------

export function normalizePhone(raw: string | null): string | null {
  if (!raw) return null;
  const digits = raw.replace(/[^\d]/g, "");
  if (digits.length < 7 || digits.length > 15) return null;
  return raw.trim().startsWith("+") ? `+${digits}` : digits;
}

export interface ValidatedOrder {
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  currency: string;
  items: {
    product_id: string;
    product_name: string;
    quantity: number;
    unit_price: number;
    line_total: number;
  }[];
  subtotal: number;
  deliveryCharge: number;
  total: number;
  fingerprint: string;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Validate an extracted order against the catalog. Items must
 * match real active products (by id, then SKU, then exact name),
 * quantity must be in stock, all items one currency, phone must
 * look like a phone. Prices/totals are recomputed here — model
 * numbers are never trusted. Returns {error} instead of a
 * partial order: unsure = handover, never a guessed order.
 */
export function validateExtractedOrder(args: {
  order: ExtractedOrder | null;
  products: CatalogProduct[];
  deliveryCharge: number;
}): { order: ValidatedOrder } | { error: string } {
  const o = args.order;
  if (!o) return { error: "no_order" };
  const name = (o.customer_name ?? "").trim();
  const address = (o.customer_address ?? "").trim();
  const phone = normalizePhone(o.customer_phone);
  if (name.length < 2) return { error: "missing_name" };
  if (!phone) return { error: "invalid_phone" };
  if (address.length < 8) return { error: "missing_address" };
  if (!o.items.length) return { error: "no_items" };

  const byId = new Map(args.products.map((p) => [p.id, p]));
  const bySku = new Map(
    args.products
      .filter((p) => p.sku)
      .map((p) => [p.sku!.trim().toLowerCase(), p]),
  );
  const byName = new Map(
    args.products.map((p) => [p.name.trim().toLowerCase(), p]),
  );

  const items: ValidatedOrder["items"] = [];
  let currency: string | null = null;
  for (const item of o.items) {
    const product =
      (item.product_id && byId.get(item.product_id)) ||
      (item.sku && bySku.get(item.sku.trim().toLowerCase())) ||
      (item.name && byName.get(item.name.trim().toLowerCase())) ||
      null;
    if (!product) return { error: "item_not_in_catalog" };
    if (item.quantity < 1 || item.quantity > 99)
      return { error: "invalid_quantity" };
    if (product.stock_quantity < item.quantity)
      return { error: "insufficient_stock" };
    if (currency && currency !== product.currency)
      return { error: "mixed_currency" };
    currency = product.currency;
    const unit = round2(Number(product.price));
    items.push({
      product_id: product.id,
      product_name: product.name,
      quantity: item.quantity,
      unit_price: unit,
      line_total: round2(unit * item.quantity),
    });
  }
  const subtotal = round2(items.reduce((s, i) => s + i.line_total, 0));
  const delivery = round2(Math.max(0, args.deliveryCharge));
  const fingerprint = [
    phone,
    ...items.map((i) => `${i.product_id}x${i.quantity}`).sort(),
  ].join("|");
  return {
    order: {
      customerName: name,
      customerPhone: phone,
      customerAddress: address,
      currency: currency ?? "MYR",
      items,
      subtotal,
      deliveryCharge: delivery,
      total: round2(subtotal + delivery),
      fingerprint,
    },
  };
}

/** Server-written order summary (amounts from validation, never
 *  from the model) — used when the model's own summary fails a
 *  guardrail or a confirmation needs restating. */
export function orderSummaryText(order: ValidatedOrder): string {
  const lines = order.items.map(
    (i) =>
      `• ${i.product_name} × ${i.quantity} — ${i.line_total.toFixed(2)} ${order.currency}`,
  );
  return [
    "Order summary:",
    ...lines,
    `Subtotal: ${order.subtotal.toFixed(2)} ${order.currency}`,
    `Delivery: ${order.deliveryCharge.toFixed(2)} ${order.currency}`,
    `Total: ${order.total.toFixed(2)} ${order.currency}`,
    `Name: ${order.customerName}`,
    `Phone: ${order.customerPhone}`,
    `Address: ${order.customerAddress}`,
    "Please reply YES to confirm this order.",
  ].join("\n");
}

// ----------------------------------------------------------------
// Rate limits / usage
// ----------------------------------------------------------------

export function turnsAllowed(args: {
  turnsToday: number;
  turnsDate: string | null;
  maxTurnsPerDay: number;
  today: string;
}): boolean {
  if (args.turnsDate !== args.today) return true;
  return args.turnsToday < args.maxTurnsPerDay;
}

export function cooldownActive(args: {
  lastAiAt: string | null;
  cooldownSeconds: number;
  now: Date;
}): boolean {
  if (!args.lastAiAt || args.cooldownSeconds <= 0) return false;
  const last = new Date(args.lastAiAt).getTime();
  if (Number.isNaN(last)) return false;
  return args.now.getTime() - last < args.cooldownSeconds * 1000;
}

/** Cost estimate only when a per-1k price is configured (env
 *  AI_AGENT_PRICE_PER_1K_TOKENS_USD); otherwise null — we never
 *  invent a provider price. */
export function estimateCostUsd(
  totalTokens: number | null,
  pricePer1kUsd: number | null,
): number | null {
  if (!totalTokens || !pricePer1kUsd || pricePer1kUsd <= 0) return null;
  return Math.round((totalTokens / 1000) * pricePer1kUsd * 1e6) / 1e6;
}

/** True when a Supabase error means migration 092 has not applied
 *  yet (feature must degrade to OFF, never crash a webhook). */
export function isMissingAiAgentTable(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: string; message?: string };
  if (e.code === "42P01" || e.code === "PGRST205") return true;
  const msg = (e.message ?? "").toLowerCase();
  return (
    (msg.includes("ai_agent_settings") ||
      msg.includes("ai_conversation_state")) &&
    (msg.includes("does not exist") ||
      msg.includes("could not find the table") ||
      msg.includes("schema cache"))
  );
}
