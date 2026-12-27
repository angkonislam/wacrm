// [CUSTOM — Angkon's fork] AI Sales Agent dispatch tests
// (feature 6 of 8, 2026-12-27; registry row 28).
// Fake in-memory Supabase + mocked provider fetch: verifies the
// OFF-by-default gate, draft storage, auto-send, handover
// pause, and order creation only after customer confirmation.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { dispatchAiSalesInbound } from "./server";

type Row = Record<string, unknown>;

class FakeQuery {
  private filters: [string, unknown][] = [];
  constructor(
    private db: FakeDb,
    private table: string,
    private op: "select" | "insert" | "upsert" | "update" | "delete",
    private payload?: Row | Row[],
  ) {}
  select() {
    return this;
  }
  eq(key: string, value: unknown) {
    this.filters.push([key, value]);
    return this;
  }
  in() {
    return this;
  }
  order() {
    return this;
  }
  limit() {
    return this;
  }
  private rows(): Row[] {
    return (this.db.tables[this.table] ?? []).filter((row) =>
      this.filters.every(([k, v]) => row[k] === v),
    );
  }
  private execute(): { data: unknown; error: null } {
    const table = (this.db.tables[this.table] ??= []);
    if (this.op === "select") return { data: this.rows(), error: null };
    if (this.op === "insert") {
      const payloads = Array.isArray(this.payload)
        ? this.payload
        : [this.payload as Row];
      const inserted = payloads.map((p, i) => ({
        id: `${this.table}-${table.length + i + 1}`,
        ...p,
      }));
      table.push(...inserted);
      return { data: inserted, error: null };
    }
    if (this.op === "upsert") {
      const p = this.payload as Row;
      const existing = table.find(
        (r) =>
          r.account_id === p.account_id &&
          r.channel === p.channel &&
          r.conversation_id === p.conversation_id,
      );
      if (existing) Object.assign(existing, p);
      else table.push({ id: `${this.table}-1`, ...p });
      return { data: null, error: null };
    }
    if (this.op === "update") {
      for (const row of this.rows()) Object.assign(row, this.payload);
      return { data: null, error: null };
    }
    this.db.tables[this.table] = table.filter(
      (row) => !this.filters.every(([k, v]) => row[k] === v),
    );
    return { data: null, error: null };
  }
  async maybeSingle() {
    const { data } = this.execute();
    const rows = data as Row[];
    return { data: rows[0] ?? null, error: null };
  }
  async single() {
    const { data } = this.execute();
    const rows = data as Row[];
    return { data: rows[0] ?? null, error: null };
  }
  then<T>(resolve: (value: { data: unknown; error: null }) => T) {
    return Promise.resolve(this.execute()).then(resolve);
  }
}

class FakeDb {
  tables: Record<string, Row[]> = {};
  from(table: string) {
    return {
      select: () => new FakeQuery(this, table, "select"),
      insert: (payload: Row | Row[]) =>
        new FakeQuery(this, table, "insert", payload),
      upsert: (payload: Row) => new FakeQuery(this, table, "upsert", payload),
      update: (payload: Row) => new FakeQuery(this, table, "update", payload),
      delete: () => new FakeQuery(this, table, "delete"),
    };
  }
}

const ACCOUNT = "acc-1";
const CONV = "conv-1";

function seedDb(settingsRow: Row | null): FakeDb {
  const db = new FakeDb();
  db.tables.ai_agent_settings = settingsRow ? [settingsRow] : [];
  db.tables.ai_conversation_state = [];
  db.tables.products = [
    {
      id: "p1",
      account_id: ACCOUNT,
      name: "Dates 500g",
      sku: "DATE-500",
      price: 25,
      compare_at_price: null,
      currency: "MYR",
      stock_quantity: 10,
      category: "Food",
      description: null,
      product_url: null,
      is_active: true,
    },
  ];
  db.tables.messages = [
    {
      conversation_id: CONV,
      sender_type: "customer",
      content_type: "text",
      content_text: "dam koto?",
      created_at: new Date().toISOString(),
    },
  ];
  db.tables.contacts = [
    { id: "c1", account_id: ACCOUNT, marketing_opt_in: "unknown" },
  ];
  db.tables.automations = [];
  db.tables.profiles = [
    { user_id: "u1", account_id: ACCOUNT, account_role: "admin" },
  ];
  db.tables.notifications = [];
  db.tables.orders = [];
  db.tables.order_items = [];
  db.tables.ai_usage_log = [];
  return db;
}

function settingsRow(overrides: Row = {}): Row {
  return {
    account_id: ACCOUNT,
    enabled: true,
    mode: "draft",
    channel_whatsapp: true,
    channel_facebook: false,
    channel_instagram: false,
    channel_tiktok: false,
    channel_website: false,
    shop_rules: "COD available",
    handover_keywords: ["refund", "human"],
    language: "auto",
    model: null,
    base_url: null,
    payment_link: null,
    delivery_charge: 8,
    max_turns_per_day: 20,
    cooldown_seconds: 0,
    takeover_minutes: 0,
    ...overrides,
  };
}

function mockProvider(replyJson: object) {
  return vi.fn(
    async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify(replyJson) } }],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
  ) as unknown as typeof fetch;
}

const baseArgs = {
  accountId: ACCOUNT,
  channel: "whatsapp" as const,
  conversationId: CONV,
  contactId: "c1",
  inboundText: "dam koto?",
  senderType: "customer",
  lastCustomerMessageAt: new Date().toISOString(),
};

beforeEach(() => {
  process.env.AI_AGENT_API_KEY = "test-key-not-real";
});
afterEach(() => {
  delete process.env.AI_AGENT_API_KEY;
});

describe("dispatchAiSalesInbound", () => {
  it("no settings row = OFF: not handled, provider never called", async () => {
    const db = seedDb(null);
    const fetchImpl = mockProvider({ reply: "x", action: "reply", confidence: 1 });
    const send = vi.fn(async () => true);
    const result = await dispatchAiSalesInbound({
      ...baseArgs,
      db: db as unknown as SupabaseClient,
      send,
      fetchImpl,
    });
    expect(result.handled).toBe(false);
    expect(result.outcome).toBe("disabled");
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("draft mode stores a pending draft and sends nothing", async () => {
    const db = seedDb(settingsRow());
    const send = vi.fn(async () => true);
    const result = await dispatchAiSalesInbound({
      ...baseArgs,
      db: db as unknown as SupabaseClient,
      send,
      fetchImpl: mockProvider({
        reply: "Dates 500g RM 25",
        action: "reply",
        confidence: 0.9,
      }),
    });
    expect(result.outcome).toBe("draft_stored");
    expect(send).not.toHaveBeenCalled();
    expect(db.tables.ai_conversation_state[0].pending_draft).toBe(
      "Dates 500g RM 25",
    );
    expect(db.tables.ai_usage_log).toHaveLength(1);
  });

  it("auto mode sends only with channel on + key; no key = no send", async () => {
    const db = seedDb(settingsRow({ mode: "auto" }));
    const send = vi.fn(async () => true);
    const result = await dispatchAiSalesInbound({
      ...baseArgs,
      db: db as unknown as SupabaseClient,
      send,
      fetchImpl: mockProvider({
        reply: "Dates 500g RM 25",
        action: "reply",
        confidence: 0.9,
      }),
    });
    expect(result.outcome).toBe("sent");
    expect(send).toHaveBeenCalledWith("Dates 500g RM 25");

    delete process.env.AI_AGENT_API_KEY;
    const db2 = seedDb(settingsRow({ mode: "auto" }));
    const send2 = vi.fn(async () => true);
    const result2 = await dispatchAiSalesInbound({
      ...baseArgs,
      db: db2 as unknown as SupabaseClient,
      send: send2,
      fetchImpl: mockProvider({ reply: "x", action: "reply", confidence: 1 }),
    });
    expect(result2.outcome).toBe("no_provider_key");
    expect(send2).not.toHaveBeenCalled();
  });

  it("handover keyword pauses AI, alerts staff, calls no provider", async () => {
    const db = seedDb(settingsRow({ mode: "auto" }));
    const fetchImpl = mockProvider({ reply: "x", action: "reply", confidence: 1 });
    const result = await dispatchAiSalesInbound({
      ...baseArgs,
      inboundText: "I want a refund",
      db: db as unknown as SupabaseClient,
      send: vi.fn(async () => true),
      fetchImpl,
    });
    expect(result.outcome).toBe("handover_keyword");
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(db.tables.ai_conversation_state[0].ai_paused).toBe(true);
    expect(db.tables.notifications).toHaveLength(1);
    expect(db.tables.notifications[0].type).toBe("ai_handover");
  });

  it("invented price from the model is blocked and handed over", async () => {
    const db = seedDb(settingsRow({ mode: "auto" }));
    const send = vi.fn(async () => true);
    const result = await dispatchAiSalesInbound({
      ...baseArgs,
      db: db as unknown as SupabaseClient,
      send,
      fetchImpl: mockProvider({
        reply: "Only RM 9.99 today!",
        action: "reply",
        confidence: 0.95,
      }),
    });
    expect(result.outcome).toBe("handover_guardrail");
    expect(send).not.toHaveBeenCalled();
    expect(db.tables.ai_conversation_state[0].ai_paused).toBe(true);
  });

  it("order: summary first, draft order only after customer confirms", async () => {
    const db = seedDb(settingsRow({ mode: "auto" }));
    const order = {
      customer_name: "Rahim Uddin",
      customer_phone: "+60123456789",
      customer_address: "Jalan Ampang 10, Kuala Lumpur",
      customer_confirmed: false,
      items: [{ product_id: "p1", quantity: 2 }],
    };
    const send = vi.fn(async () => true);
    // Turn 1: model wants to create immediately — must NOT.
    const first = await dispatchAiSalesInbound({
      ...baseArgs,
      inboundText: "order korte chai",
      db: db as unknown as SupabaseClient,
      send,
      fetchImpl: mockProvider({
        reply: "Order placed!",
        action: "create_order",
        confidence: 0.9,
        order: { ...order, customer_confirmed: true },
      }),
    });
    expect(first.outcome).toBe("sent");
    expect(db.tables.orders).toHaveLength(0);
    expect(send.mock.calls[0][0]).toContain("Order summary");
    expect(send.mock.calls[0][0]).toContain("Total: 58.00 MYR");

    // Turn 2: customer confirms — now the pending order is created.
    db.tables.messages.push({
      conversation_id: CONV,
      sender_type: "customer",
      content_type: "text",
      content_text: "yes",
      created_at: new Date().toISOString(),
    });
    const second = await dispatchAiSalesInbound({
      ...baseArgs,
      inboundText: "yes",
      db: db as unknown as SupabaseClient,
      send,
      fetchImpl: mockProvider({
        reply: "Thank you!",
        action: "create_order",
        confidence: 0.9,
        order: { ...order, customer_confirmed: true },
      }),
    });
    expect(second.outcome).toBe("sent");
    expect(db.tables.orders).toHaveLength(1);
    expect(db.tables.orders[0].status).toBe("pending");
    expect(db.tables.orders[0].source).toBe("ai-agent");
    expect(db.tables.orders[0].total).toBe(58);
    expect(db.tables.order_items).toHaveLength(1);
    expect(
      db.tables.notifications.some((n) => n.type === "ai_order"),
    ).toBe(true);
  });

  it("provider failure = no reply, handled, never throws", async () => {
    const db = seedDb(settingsRow({ mode: "auto" }));
    const send = vi.fn(async () => true);
    const fetchImpl = vi.fn(async () => {
      throw new Error("network down");
    }) as unknown as typeof fetch;
    const result = await dispatchAiSalesInbound({
      ...baseArgs,
      db: db as unknown as SupabaseClient,
      send,
      fetchImpl,
    });
    expect(result.handled).toBe(true);
    expect(result.outcome).toBe("provider_error");
    expect(send).not.toHaveBeenCalled();
  });
});
