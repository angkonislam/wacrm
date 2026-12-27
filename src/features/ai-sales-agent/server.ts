// [CUSTOM — Angkon's fork] AI Sales Agent server orchestration
// (feature 6 of 8, 2026-12-27; registry row 28).
//
// Entry point: dispatchAiSalesInbound(), hooked minimally into
// each channel's inbound path AFTER deterministic responders
// (WhatsApp flows/automations, FB/IG comment keyword rules,
// TikTok DM keyword rules, website FAQ rules — keyword/away
// first; automation-rules PR #21 keeps that precedence when it
// merges: its rules run before this dispatch, and an active
// keyword/new-message automation also makes this stand down).
//
// Fail-safe contract: this module NEVER throws into a webhook.
// Any error = no reply, human flow unaffected, ack intact.
// Auto-send only through the caller's send callback, only when
// canAutoSend() passes every gate. Draft mode stores a pending
// draft for staff instead of sending.

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildSystemPrompt,
  canAutoSend,
  canGenerateDraft,
  cooldownActive,
  DEFAULT_SETTINGS,
  detectHandoverTrigger,
  estimateCostUsd,
  guardrailViolation,
  isExplicitConfirmation,
  isMissingAiAgentTable,
  isWithinAiWindow,
  orderSummaryText,
  parseAiReply,
  sanitizeSettings,
  turnsAllowed,
  validateExtractedOrder,
  type AiAgentSettings,
  type AiChannel,
  type CatalogProduct,
  type ExtractedOrder,
  type ParsedAiReply,
  type ValidatedOrder,
} from "./logic";
import {
  callProvider,
  providerKeyConfigured,
  resolveProviderConfig,
  validateBaseUrl,
  type ChatTurn,
} from "./provider";

type Row = Record<string, unknown>;

export interface LoadedSettings {
  settings: AiAgentSettings;
  pendingMigration: boolean;
}

export async function loadAiAgentSettings(
  db: SupabaseClient,
  accountId: string,
): Promise<LoadedSettings> {
  try {
    const { data, error } = await db
      .from("ai_agent_settings")
      .select("*")
      .eq("account_id", accountId)
      .maybeSingle();
    if (error) {
      return {
        settings: { ...DEFAULT_SETTINGS },
        pendingMigration: isMissingAiAgentTable(error),
      };
    }
    if (!data) return { settings: { ...DEFAULT_SETTINGS }, pendingMigration: false };
    return { settings: sanitizeSettings(data as Row), pendingMigration: false };
  } catch {
    return { settings: { ...DEFAULT_SETTINGS }, pendingMigration: false };
  }
}

export async function saveAiAgentSettings(
  db: SupabaseClient,
  accountId: string,
  userId: string,
  input: unknown,
): Promise<{ settings: AiAgentSettings } | { error: string }> {
  const settings = sanitizeSettings(input);
  if (settings.baseUrl && !validateBaseUrl(settings.baseUrl)) {
    return { error: "invalid_base_url" };
  }
  if (settings.paymentLink) {
    try {
      const u = new URL(settings.paymentLink);
      if (u.protocol !== "https:") return { error: "invalid_payment_link" };
    } catch {
      return { error: "invalid_payment_link" };
    }
  }
  const { error } = await db.from("ai_agent_settings").upsert(
    {
      account_id: accountId,
      enabled: settings.enabled,
      mode: settings.mode,
      channel_whatsapp: settings.channels.whatsapp,
      channel_facebook: settings.channels.facebook,
      channel_instagram: settings.channels.instagram,
      channel_tiktok: settings.channels.tiktok,
      channel_website: settings.channels.website,
      shop_rules: settings.shopRules,
      handover_keywords: settings.handoverKeywords,
      language: settings.language,
      model: settings.model,
      base_url: settings.baseUrl,
      payment_link: settings.paymentLink,
      delivery_charge: settings.deliveryCharge,
      max_turns_per_day: settings.maxTurnsPerDay,
      cooldown_seconds: settings.cooldownSeconds,
      takeover_minutes: settings.takeoverMinutes,
      updated_by: userId,
    },
    { onConflict: "account_id" },
  );
  if (error) {
    return {
      error: isMissingAiAgentTable(error) ? "pending_migration" : "save_failed",
    };
  }
  return { settings };
}

// ----------------------------------------------------------------
// Conversation state
// ----------------------------------------------------------------

export interface AiConversationState {
  aiPaused: boolean;
  pauseReason: string | null;
  pausedAt: string | null;
  resumeAt: string | null;
  pendingDraft: string | null;
  pendingDraftAt: string | null;
  lastAiAt: string | null;
  turnsToday: number;
  turnsDate: string | null;
  collectedOrder: {
    order: ExtractedOrder;
    awaiting_confirmation: boolean;
    created_fingerprint?: string;
  } | null;
  lastOrderId: string | null;
}

const EMPTY_STATE: AiConversationState = {
  aiPaused: false,
  pauseReason: null,
  pausedAt: null,
  resumeAt: null,
  pendingDraft: null,
  pendingDraftAt: null,
  lastAiAt: null,
  turnsToday: 0,
  turnsDate: null,
  collectedOrder: null,
  lastOrderId: null,
};

function mapState(row: Row | null): AiConversationState {
  if (!row) return { ...EMPTY_STATE };
  return {
    aiPaused: row.ai_paused === true,
    pauseReason: (row.pause_reason as string) ?? null,
    pausedAt: (row.paused_at as string) ?? null,
    resumeAt: (row.resume_at as string) ?? null,
    pendingDraft: (row.pending_draft as string) ?? null,
    pendingDraftAt: (row.pending_draft_at as string) ?? null,
    lastAiAt: (row.last_ai_at as string) ?? null,
    turnsToday: Number(row.turns_today ?? 0),
    turnsDate: (row.turns_date as string) ?? null,
    collectedOrder:
      (row.collected_order as AiConversationState["collectedOrder"]) ?? null,
    lastOrderId: (row.last_order_id as string) ?? null,
  };
}

export async function loadConversationState(
  db: SupabaseClient,
  accountId: string,
  channel: AiChannel,
  conversationId: string,
): Promise<AiConversationState> {
  try {
    const { data, error } = await db
      .from("ai_conversation_state")
      .select("*")
      .eq("account_id", accountId)
      .eq("channel", channel)
      .eq("conversation_id", conversationId)
      .maybeSingle();
    if (error || !data) return { ...EMPTY_STATE };
    return mapState(data as Row);
  } catch {
    return { ...EMPTY_STATE };
  }
}

async function upsertState(
  db: SupabaseClient,
  accountId: string,
  channel: AiChannel,
  conversationId: string,
  contactId: string | null,
  patch: Row,
): Promise<void> {
  try {
    await db.from("ai_conversation_state").upsert(
      {
        account_id: accountId,
        channel,
        conversation_id: conversationId,
        contact_id: contactId,
        ...patch,
      },
      { onConflict: "account_id,channel,conversation_id" },
    );
  } catch {
    /* state is best-effort; never break the human flow */
  }
}

/** One-tap pause/resume from the inbox (agent+ via API route). */
export async function setAiPaused(
  db: SupabaseClient,
  accountId: string,
  channel: AiChannel,
  conversationId: string,
  paused: boolean,
  reason = "manual",
): Promise<void> {
  await upsertState(db, accountId, channel, conversationId, null, {
    ai_paused: paused,
    pause_reason: paused ? reason : null,
    paused_at: paused ? new Date().toISOString() : null,
    resume_at: null,
    ...(paused ? {} : { pending_draft: null, pending_draft_at: null }),
  });
}

// ----------------------------------------------------------------
// Catalog / history / notifications / usage
// ----------------------------------------------------------------

export async function loadCatalog(
  db: SupabaseClient,
  accountId: string,
): Promise<CatalogProduct[]> {
  try {
    const { data, error } = await db
      .from("products")
      .select(
        "id, name, sku, price, compare_at_price, currency, stock_quantity, category, description, product_url",
      )
      .eq("account_id", accountId)
      .eq("is_active", true)
      .order("name")
      .limit(100);
    if (error || !data) return [];
    return (data as Row[]).map((r) => ({
      id: r.id as string,
      name: r.name as string,
      sku: (r.sku as string) ?? null,
      price: Number(r.price ?? 0),
      compare_at_price:
        r.compare_at_price == null ? null : Number(r.compare_at_price),
      currency: (r.currency as string) ?? "MYR",
      stock_quantity: Number(r.stock_quantity ?? 0),
      category: (r.category as string) ?? null,
      description: (r.description as string) ?? null,
      product_url: (r.product_url as string) ?? null,
    }));
  } catch {
    return [];
  }
}

async function loadHistory(
  db: SupabaseClient,
  accountId: string,
  channel: AiChannel,
  conversationId: string,
): Promise<ChatTurn[]> {
  try {
    if (channel === "whatsapp") {
      const { data } = await db
        .from("messages")
        .select("sender_type, content_text")
        .eq("conversation_id", conversationId)
        .eq("content_type", "text")
        .order("created_at", { ascending: false })
        .limit(12);
      return ((data ?? []) as Row[])
        .reverse()
        .filter((m) => typeof m.content_text === "string" && m.content_text.trim())
        .map((m) => ({
          role: m.sender_type === "customer" ? ("user" as const) : ("assistant" as const),
          content: (m.content_text as string).trim().slice(0, 1000),
        }));
    }
    const { data } = await db
      .from("channel_messages")
      .select("sender_type, content_text")
      .eq("account_id", accountId)
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: false })
      .limit(12);
    return ((data ?? []) as Row[])
      .reverse()
      .filter((m) => typeof m.content_text === "string" && m.content_text.trim())
      .map((m) => ({
        role: m.sender_type === "customer" ? ("user" as const) : ("assistant" as const),
        content: (m.content_text as string).trim().slice(0, 1000),
      }));
  } catch {
    return [];
  }
}

/** Staff alert through the existing notifications table (092
 *  widens its type check). Best-effort: never throws. */
async function notifyStaff(
  db: SupabaseClient,
  args: {
    accountId: string;
    channel: AiChannel;
    conversationId: string;
    contactId: string | null;
    type: "ai_handover" | "ai_order";
    title: string;
    body: string;
  },
): Promise<void> {
  try {
    const { data: members } = await db
      .from("profiles")
      .select("user_id")
      .eq("account_id", args.accountId)
      .in("account_role", ["owner", "admin", "agent"]);
    const rows = ((members ?? []) as Row[])
      .map((m) => m.user_id as string)
      .filter(Boolean)
      .map((userId) => ({
        account_id: args.accountId,
        user_id: userId,
        type: args.type,
        conversation_id: args.channel === "whatsapp" ? args.conversationId : null,
        channel_conversation_id:
          args.channel === "whatsapp" ? null : args.conversationId,
        contact_id: args.contactId,
        title: args.title,
        body: args.body,
      }));
    if (rows.length) await db.from("notifications").insert(rows);
  } catch {
    /* notifications are best-effort */
  }
}

async function logUsage(
  db: SupabaseClient,
  args: {
    accountId: string;
    channel: AiChannel;
    conversationId: string | null;
    mode: "sales_auto" | "sales_draft" | "sales_test";
    model: string;
    usage: { promptTokens: number; completionTokens: number; totalTokens: number } | null;
    outcome: string;
    pricePer1kUsd: number | null;
  },
): Promise<void> {
  const row = {
    account_id: args.accountId,
    conversation_id: args.channel === "whatsapp" ? args.conversationId : null,
    mode: args.mode,
    provider: "openai_compatible",
    model: args.model,
    prompt_tokens: args.usage?.promptTokens ?? 0,
    completion_tokens: args.usage?.completionTokens ?? 0,
    total_tokens: args.usage?.totalTokens ?? 0,
    channel: args.channel,
    source: "ai_sales_agent",
    outcome: args.outcome,
    estimated_cost_usd: estimateCostUsd(
      args.usage?.totalTokens ?? null,
      args.pricePer1kUsd,
    ),
  };
  try {
    const { error } = await db.from("ai_usage_log").insert(row);
    if (error) {
      // Pre-092 shape fallback (mode/provider checks are narrower).
      await db.from("ai_usage_log").insert({
        account_id: row.account_id,
        conversation_id: row.conversation_id,
        mode: args.mode === "sales_auto" ? "auto_reply" : "draft",
        provider: "openai_compatible",
        model: row.model,
        prompt_tokens: row.prompt_tokens,
        completion_tokens: row.completion_tokens,
        total_tokens: row.total_tokens,
      });
    }
  } catch {
    /* usage logging must never fail a reply */
  }
}

export async function usageSummary(db: SupabaseClient, accountId: string) {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  try {
    const { data } = await db
      .from("ai_usage_log")
      .select("mode, channel, model, total_tokens, estimated_cost_usd, outcome, created_at")
      .eq("account_id", accountId)
      .eq("source", "ai_sales_agent")
      .order("created_at", { ascending: false })
      .limit(200);
    const rows = (data ?? []) as Row[];
    const todayRows = rows.filter(
      (r) => new Date(r.created_at as string) >= today,
    );
    return {
      todayCount: todayRows.length,
      todayTokens: todayRows.reduce((s, r) => s + Number(r.total_tokens ?? 0), 0),
      totalTokens: rows.reduce((s, r) => s + Number(r.total_tokens ?? 0), 0),
      estimatedCostUsd: rows.reduce(
        (s, r) => s + Number(r.estimated_cost_usd ?? 0),
        0,
      ),
      recent: rows.slice(0, 20),
    };
  } catch {
    return { todayCount: 0, todayTokens: 0, totalTokens: 0, estimatedCostUsd: 0, recent: [] };
  }
}

// ----------------------------------------------------------------
// Core turn
// ----------------------------------------------------------------

interface TurnResult {
  parsed: ParsedAiReply;
  products: CatalogProduct[];
  model: string;
}

async function runModelTurn(args: {
  db: SupabaseClient;
  accountId: string;
  channel: AiChannel;
  conversationId: string | null;
  settings: AiAgentSettings;
  history: ChatTurn[];
  mode: "sales_auto" | "sales_draft" | "sales_test";
  fetchImpl?: typeof fetch;
}): Promise<TurnResult> {
  const config = resolveProviderConfig(args.settings);
  if (!config) throw new Error("no_provider_key");
  const products = await loadCatalog(args.db, args.accountId);
  const systemPrompt = buildSystemPrompt({
    settings: args.settings,
    products,
    channel: args.channel,
  });
  const { text, usage } = await callProvider({
    config,
    systemPrompt,
    messages: args.history.slice(-12),
    fetchImpl: args.fetchImpl,
  });
  const parsed = parseAiReply(text);
  await logUsage(args.db, {
    accountId: args.accountId,
    channel: args.channel,
    conversationId: args.conversationId,
    mode: args.mode,
    model: config.model,
    usage,
    outcome: parsed.action,
    pricePer1kUsd: config.pricePer1kUsd,
  });
  return { parsed, products, model: config.model };
}

async function pauseForHandover(
  db: SupabaseClient,
  args: {
    accountId: string;
    channel: AiChannel;
    conversationId: string;
    contactId: string | null;
    settings: AiAgentSettings;
    reason: string;
  },
): Promise<void> {
  const now = new Date();
  await upsertState(db, args.accountId, args.channel, args.conversationId, args.contactId, {
    ai_paused: true,
    pause_reason: args.reason,
    paused_at: now.toISOString(),
    resume_at:
      args.settings.takeoverMinutes > 0
        ? new Date(now.getTime() + args.settings.takeoverMinutes * 60000).toISOString()
        : null,
    pending_draft: null,
    pending_draft_at: null,
  });
  await notifyStaff(db, {
    accountId: args.accountId,
    channel: args.channel,
    conversationId: args.conversationId,
    contactId: args.contactId,
    type: "ai_handover",
    title: "AI sales agent handed over",
    body: `${args.channel} conversation needs a human (${args.reason}). AI is paused there until resumed.`,
  });
}

async function createDraftOrder(
  db: SupabaseClient,
  args: {
    accountId: string;
    channel: AiChannel;
    conversationId: string;
    contactId: string | null;
    validated: ValidatedOrder;
  },
): Promise<string | null> {
  const v = args.validated;
  const { data, error } = await db
    .from("orders")
    .insert({
      account_id: args.accountId,
      contact_id: args.contactId,
      conversation_id: args.channel === "whatsapp" ? args.conversationId : null,
      status: "pending",
      source: "ai-agent",
      currency: v.currency,
      subtotal: v.subtotal,
      delivery_charge: v.deliveryCharge,
      discount: 0,
      total: v.total,
      cod_amount: v.total,
      payment_method: "cod",
      payment_status: "unpaid",
      customer_name: v.customerName,
      customer_phone: v.customerPhone,
      customer_address: v.customerAddress,
      note: `AI sales agent order via ${args.channel} chat — customer confirmed the summary in chat. Staff: verify before confirming.`,
    })
    .select("id")
    .single();
  if (error || !data) return null;
  const orderId = (data as Row).id as string;
  const { error: itemsError } = await db.from("order_items").insert(
    v.items.map((i) => ({
      order_id: orderId,
      product_id: i.product_id,
      product_name: i.product_name,
      quantity: i.quantity,
      unit_price: i.unit_price,
      line_total: i.line_total,
    })),
  );
  if (itemsError) {
    await db.from("orders").delete().eq("id", orderId).eq("account_id", args.accountId);
    return null;
  }
  await notifyStaff(db, {
    accountId: args.accountId,
    channel: args.channel,
    conversationId: args.conversationId,
    contactId: args.contactId,
    type: "ai_order",
    title: "AI sales agent took an order",
    body: `Pending order from ${args.channel} chat: ${v.total.toFixed(2)} ${v.currency} for ${v.customerName}. Verify and confirm in Orders.`,
  });
  return orderId;
}

// ----------------------------------------------------------------
// Inbound dispatch (webhook hook)
// ----------------------------------------------------------------

export interface DispatchResult {
  /** True when the sales agent owns this turn (other AI responders
   *  must stand down). False = feature off for this channel, the
   *  rest of the system behaves exactly as before. */
  handled: boolean;
  outcome: string;
  replyText?: string;
}

export async function dispatchAiSalesInbound(args: {
  db: SupabaseClient;
  accountId: string;
  channel: AiChannel;
  conversationId: string;
  contactId?: string | null;
  inboundText: string;
  senderType?: string;
  lastCustomerMessageAt?: string | null;
  assignedAgentId?: string | null;
  /** Channel send callback (auto mode only). Must record the
   *  outbound message itself. Return false on send failure. */
  send?: (text: string) => Promise<boolean>;
  fetchImpl?: typeof fetch;
}): Promise<DispatchResult> {
  const notHandled = (outcome: string): DispatchResult => ({ handled: false, outcome });
  try {
    if ((args.senderType ?? "customer") !== "customer")
      return notHandled("not_customer");
    if (!args.inboundText.trim()) return notHandled("empty");

    const { settings } = await loadAiAgentSettings(args.db, args.accountId);
    // OFF by default: account or channel off = behave as if the
    // feature does not exist.
    if (!settings.enabled || !settings.channels[args.channel]) {
      return notHandled("disabled");
    }
    // From here the sales agent owns the turn (prevents the
    // upstream AI auto-reply double-texting the customer).
    const handled = (outcome: string, replyText?: string): DispatchResult => ({
      handled: true,
      outcome,
      replyText,
    });

    let contactId = args.contactId ?? null;
    if (!contactId && args.channel !== "whatsapp") {
      try {
        const { data: conv } = await args.db
          .from("channel_conversations")
          .select("contact_id")
          .eq("id", args.conversationId)
          .eq("account_id", args.accountId)
          .maybeSingle();
        contactId = ((conv as Row | null)?.contact_id as string) ?? null;
      } catch {
        /* contact link is optional */
      }
    }
    let state = await loadConversationState(
      args.db,
      args.accountId,
      args.channel,
      args.conversationId,
    );
    // Takeover timer: auto-resume when it expires.
    if (
      state.aiPaused &&
      state.resumeAt &&
      new Date(state.resumeAt).getTime() <= Date.now()
    ) {
      await setAiPaused(args.db, args.accountId, args.channel, args.conversationId, false);
      state = { ...state, aiPaused: false, pauseReason: null, resumeAt: null };
    }
    if (state.aiPaused) return handled("ai_paused");

    // Opt-out is absolute for AI-initiated replies.
    if (contactId) {
      try {
        const { data: contact } = await args.db
          .from("contacts")
          .select("marketing_opt_in")
          .eq("id", contactId)
          .eq("account_id", args.accountId)
          .maybeSingle();
        if ((contact as Row | null)?.marketing_opt_in === "opted_out") {
          return handled("opted_out");
        }
      } catch {
        /* pre-opt-in-migration: treat as not opted out */
      }
    }

    // Deterministic handover triggers — before spending tokens.
    const trigger = detectHandoverTrigger(args.inboundText, settings.handoverKeywords);
    if (trigger) {
      await pauseForHandover(args.db, {
        accountId: args.accountId,
        channel: args.channel,
        conversationId: args.conversationId,
        contactId,
        settings,
        reason: `keyword:${trigger}`,
      });
      return handled("handover_keyword");
    }

    // WhatsApp automation precedence (keyword/away first).
    if (args.channel === "whatsapp") {
      try {
        const { data: autoResponders } = await args.db
          .from("automations")
          .select("id")
          .eq("account_id", args.accountId)
          .eq("is_active", true)
          .in("trigger_type", ["new_message_received", "keyword_match"])
          .limit(1);
        if (autoResponders && autoResponders.length > 0) {
          return handled("automation_precedence");
        }
      } catch {
        /* automations table shape is upstream-stable; ignore */
      }
    }

    const keyConfigured = providerKeyConfigured();
    const withinWindow = isWithinAiWindow(
      args.channel,
      args.lastCustomerMessageAt ?? new Date().toISOString(),
    );
    const autoGate = canAutoSend({
      settings,
      channel: args.channel,
      keyConfigured,
      aiPaused: false,
      optedOut: false,
      withinWindow,
      senderType: "customer",
    });
    const draftGate = canGenerateDraft({ settings, keyConfigured });
    if (!draftGate.ok) return handled(draftGate.reason);
    // A human owns the thread: no auto-send. Draft mode still
    // prepares a suggestion for that human.
    if (settings.mode === "auto" && args.assignedAgentId) {
      return handled("human_assigned");
    }
    if (settings.mode === "auto" && !autoGate.ok) return handled(autoGate.reason);

    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    if (
      !turnsAllowed({
        turnsToday: state.turnsToday,
        turnsDate: state.turnsDate,
        maxTurnsPerDay: settings.maxTurnsPerDay,
        today,
      })
    ) {
      return handled("daily_turn_cap");
    }
    if (
      cooldownActive({
        lastAiAt: state.lastAiAt,
        cooldownSeconds: settings.cooldownSeconds,
        now,
      })
    ) {
      return handled("cooldown");
    }
    // Claim the turn before the provider call (fail-safe on cost).
    await upsertState(args.db, args.accountId, args.channel, args.conversationId, contactId, {
      last_ai_at: now.toISOString(),
      turns_today: state.turnsDate === today ? state.turnsToday + 1 : 1,
      turns_date: today,
    });

    const history = await loadHistory(
      args.db,
      args.accountId,
      args.channel,
      args.conversationId,
    );
    if (!history.length || history[history.length - 1].role !== "user") {
      history.push({ role: "user", content: args.inboundText.trim().slice(0, 1000) });
    }

    let turn: TurnResult;
    try {
      turn = await runModelTurn({
        db: args.db,
        accountId: args.accountId,
        channel: args.channel,
        conversationId: args.conversationId,
        settings,
        history,
        mode: settings.mode === "auto" ? "sales_auto" : "sales_draft",
        fetchImpl: args.fetchImpl,
      });
    } catch (err) {
      console.error("[ai-sales-agent] provider failed, no reply:", err);
      return handled("provider_error");
    }
    const { parsed, products } = turn;

    if (parsed.action === "handover" || parsed.confidence < 0.5) {
      await pauseForHandover(args.db, {
        accountId: args.accountId,
        channel: args.channel,
        conversationId: args.conversationId,
        contactId,
        settings,
        reason: parsed.handoverReason ?? "low_confidence",
      });
      return handled("handover");
    }

    let replyText = parsed.reply;
    let collected = state.collectedOrder;
    let summaryAmounts: number[] = [];

    // --- Order state machine -------------------------------------
    const explicitConfirm = isExplicitConfirmation(args.inboundText);
    const wantsCreate =
      parsed.action === "create_order" ||
      (explicitConfirm && collected?.awaiting_confirmation);
    if (parsed.action === "confirm_order" || wantsCreate) {
      const candidate = parsed.order ?? collected?.order ?? null;
      const validated = validateExtractedOrder({
        order: candidate,
        products,
        deliveryCharge: settings.deliveryCharge,
      });
      if ("error" in validated) {
        if (wantsCreate) {
          await pauseForHandover(args.db, {
            accountId: args.accountId,
            channel: args.channel,
            conversationId: args.conversationId,
            contactId,
            settings,
            reason: `order_validation:${validated.error}`,
          });
          return handled("handover_order_validation");
        }
        // confirm_order with missing fields: fall through and let
        // the model's reply ask for what's missing.
      } else {
        const v = validated.order;
        const confirmed =
          collected?.awaiting_confirmation &&
          (explicitConfirm || candidate?.customer_confirmed);
        if (!confirmed) {
          // First summary: server-written amounts, wait for an
          // explicit customer confirmation in a LATER message.
          collected = {
            order: candidate as ExtractedOrder,
            awaiting_confirmation: true,
          };
          replyText = orderSummaryText(v);
          summaryAmounts = [v.subtotal, v.deliveryCharge, v.total];
        } else if (collected?.created_fingerprint === v.fingerprint) {
          replyText = parsed.reply || "Your order is already placed. Thank you!";
        } else {
          const orderId = await createDraftOrder(args.db, {
            accountId: args.accountId,
            channel: args.channel,
            conversationId: args.conversationId,
            contactId,
            validated: v,
          });
          if (!orderId) {
            await pauseForHandover(args.db, {
              accountId: args.accountId,
              channel: args.channel,
              conversationId: args.conversationId,
              contactId,
              settings,
              reason: "order_create_failed",
            });
            return handled("handover_order_create_failed");
          }
          collected = {
            order: candidate as ExtractedOrder,
            awaiting_confirmation: false,
            created_fingerprint: v.fingerprint,
          };
          await upsertState(args.db, args.accountId, args.channel, args.conversationId, contactId, {
            last_order_id: orderId,
          });
          const violation = guardrailViolation({
            reply: replyText,
            products,
            settings,
            allowedAmounts: [v.subtotal, v.total],
          });
          if (violation || !replyText) {
            replyText =
              "Thank you! Your order has been placed and our team will confirm it shortly.";
          }
        }
      }
    } else if (parsed.action === "collect_order" && parsed.order) {
      collected = { order: parsed.order, awaiting_confirmation: false };
    }

    if (collected !== state.collectedOrder) {
      await upsertState(args.db, args.accountId, args.channel, args.conversationId, contactId, {
        collected_order: collected,
      });
    }

    // --- Guardrail post-check ------------------------------------
    const violation = guardrailViolation({
      reply: replyText,
      products,
      settings,
      allowedAmounts: summaryAmounts,
    });
    if (violation) {
      await pauseForHandover(args.db, {
        accountId: args.accountId,
        channel: args.channel,
        conversationId: args.conversationId,
        contactId,
        settings,
        reason: `guardrail:${violation}`,
      });
      return handled("handover_guardrail");
    }
    if (!replyText.trim()) return handled("empty_reply");

    // --- Deliver: draft store vs auto-send -----------------------
    if (settings.mode === "draft") {
      await upsertState(args.db, args.accountId, args.channel, args.conversationId, contactId, {
        pending_draft: replyText,
        pending_draft_at: new Date().toISOString(),
      });
      return handled("draft_stored", replyText);
    }
    if (!args.send) return handled("no_send_callback");
    let sent = false;
    try {
      sent = await args.send(replyText);
    } catch {
      sent = false;
    }
    if (!sent) return handled("send_failed");
    await upsertState(args.db, args.accountId, args.channel, args.conversationId, contactId, {
      pending_draft: null,
      pending_draft_at: null,
    });
    return handled("sent", replyText);
  } catch (err) {
    // Webhook ack must never break because of the AI.
    console.error("[ai-sales-agent] dispatch failed, no reply:", err);
    return { handled: true, outcome: "dispatch_error" };
  }
}

// ----------------------------------------------------------------
// Manual draft + Settings test box
// ----------------------------------------------------------------

export interface DraftResult {
  draft: string;
  action: string;
  confidence: number;
  handoverReason: string | null;
  grounding: { productCount: number; productNames: string[] };
  orderSummary: string | null;
}

export async function generateSalesDraft(args: {
  db: SupabaseClient;
  accountId: string;
  channel: AiChannel;
  conversationId: string | null;
  /** Test box: simulate this customer message, send nothing,
   *  create no order, allowed while the agent is still OFF
   *  (admin explicitly testing, like the upstream playground). */
  simulateText?: string;
  fetchImpl?: typeof fetch;
}): Promise<DraftResult | { error: string }> {
  const { settings, pendingMigration } = await loadAiAgentSettings(
    args.db,
    args.accountId,
  );
  if (pendingMigration) return { error: "pending_migration" };
  const keyConfigured = providerKeyConfigured();
  if (!args.simulateText) {
    const gate = canGenerateDraft({ settings, keyConfigured });
    if (!gate.ok) return { error: gate.reason };
  } else if (!keyConfigured) {
    return { error: "no_provider_key" };
  }

  const history: ChatTurn[] = args.simulateText
    ? [{ role: "user", content: args.simulateText.slice(0, 1000) }]
    : await loadHistory(
        args.db,
        args.accountId,
        args.channel,
        args.conversationId ?? "",
      );
  if (!history.length) return { error: "no_messages" };

  // Deterministic handover keywords also apply to drafts.
  const lastUser = [...history].reverse().find((m) => m.role === "user");
  const trigger = lastUser
    ? detectHandoverTrigger(lastUser.content, settings.handoverKeywords)
    : null;

  let turn: TurnResult;
  try {
    turn = await runModelTurn({
      db: args.db,
      accountId: args.accountId,
      channel: args.channel,
      conversationId: args.conversationId,
      settings,
      history,
      mode: args.simulateText ? "sales_test" : "sales_draft",
      fetchImpl: args.fetchImpl,
    });
  } catch {
    return { error: "provider_error" };
  }
  const { parsed, products } = turn;
  const grounding = {
    productCount: products.length,
    productNames: products.slice(0, 20).map((p) => p.name),
  };

  if (trigger || parsed.action === "handover" || parsed.confidence < 0.5) {
    const reason = trigger
      ? `keyword:${trigger}`
      : (parsed.handoverReason ?? "low_confidence");
    if (!args.simulateText && args.conversationId) {
      await pauseForHandover(args.db, {
        accountId: args.accountId,
        channel: args.channel,
        conversationId: args.conversationId,
        contactId: null,
        settings,
        reason,
      });
    }
    return {
      draft: "",
      action: "handover",
      confidence: parsed.confidence,
      handoverReason: reason,
      grounding,
      orderSummary: null,
    };
  }

  let orderSummary: string | null = null;
  if (parsed.order && parsed.action !== "reply") {
    const validated = validateExtractedOrder({
      order: parsed.order,
      products,
      deliveryCharge: settings.deliveryCharge,
    });
    if (!("error" in validated)) orderSummary = orderSummaryText(validated.order);
  }
  const violation = guardrailViolation({
    reply: parsed.reply,
    products,
    settings,
  });
  if (violation) {
    return {
      draft: "",
      action: "handover",
      confidence: parsed.confidence,
      handoverReason: `guardrail:${violation}`,
      grounding,
      orderSummary,
    };
  }
  return {
    draft: parsed.reply,
    action: parsed.action,
    confidence: parsed.confidence,
    handoverReason: null,
    grounding,
    orderSummary,
  };
}
