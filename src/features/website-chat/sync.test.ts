// [CUSTOM — Angkon's fork] Regression tests for the 2026-12-29
// live website-chat contact_required bug: format-variant phone
// lookup, profiles.user_id owner fallback, unique-violation
// retry, and conversation-link error handling.
import { describe, expect, it } from "vitest";
import { captureContact, findConversation, type WebsiteIntegration } from "./sync";
import { DEFAULT_WIDGET_CONFIG } from "./logic";

const integration: WebsiteIntegration = {
  id: "int-1",
  accountId: "acct-1",
  enabled: true,
  siteKey: "wsk_test",
  config: DEFAULT_WIDGET_CONFIG,
  createdBy: null,
};

interface FakeOpts {
  contacts?: Array<Record<string, unknown>>;
  ownerUserId?: string | null;
  insertError?: { code: string } | null;
  insertedId?: string;
  linkError?: { code: string } | null;
  /** contacts returned on the 2nd+ lookup (unique race retry) */
  retryContacts?: Array<Record<string, unknown>>;
  conversation?: Record<string, unknown> | null;
}

function fakeDb(opts: FakeOpts) {
  const calls: Array<{ table: string; op: string; payload?: unknown }> = [];
  let contactLookups = 0;
  const db = {
    from(table: string) {
      const builder: Record<string, unknown> = {};
      let op = "select";
      const chain = () => builder;
      builder.select = () => chain();
      builder.eq = () => chain();
      builder.in = () => chain();
      builder.limit = () => chain();
      builder.insert = (payload: unknown) => {
        op = "insert";
        calls.push({ table, op, payload });
        return chain();
      };
      builder.update = (payload: unknown) => {
        op = "update";
        calls.push({ table, op, payload });
        return chain();
      };
      builder.maybeSingle = async () => {
        if (table === "channel_conversations") {
          return { data: opts.conversation ?? null, error: null };
        }
        if (table === "profiles") {
          return {
            data: opts.ownerUserId ? { user_id: opts.ownerUserId } : null,
            error: null,
          };
        }
        return { data: null, error: null };
      };
      builder.single = async () => {
        if (opts.insertError) return { data: null, error: opts.insertError };
        return { data: { id: opts.insertedId ?? "new-contact" }, error: null };
      };
      builder.then = (resolve: (v: unknown) => void) => {
        if (table === "contacts" && op === "select") {
          contactLookups += 1;
          const rows =
            contactLookups > 1 && opts.retryContacts
              ? opts.retryContacts
              : (opts.contacts ?? []);
          resolve({ data: rows, error: null });
        } else if (table === "channel_conversations" && op === "update") {
          resolve({ data: null, error: opts.linkError ?? null });
        } else {
          resolve({ data: null, error: null });
        }
      };
      return builder;
    },
  };
  return { db: db as never, calls };
}

describe("captureContact (2026-12-29 contact_required fix)", () => {
  it("links an existing contact stored as +6012… when visitor types 6012…", async () => {
    const { db, calls } = fakeDb({
      contacts: [{ id: "c1", phone: "+60123456789", name: "Rahim Test" }],
    });
    const id = await captureContact(db, integration, "conv-1", "Test", "+60123456789");
    expect(id).toBe("c1");
    expect(calls.some((c) => c.table === "contacts" && c.op === "insert")).toBe(false);
    expect(
      calls.some(
        (c) =>
          c.table === "channel_conversations" &&
          (c.payload as { contact_id?: string }).contact_id === "c1",
      ),
    ).toBe(true);
  });

  it("creates a fresh contact owned by profiles.user_id (auth id)", async () => {
    const { db, calls } = fakeDb({ contacts: [], ownerUserId: "auth-owner-1" });
    const id = await captureContact(db, integration, "conv-1", "Visitor", "+60198765432");
    expect(id).toBe("new-contact");
    const insert = calls.find((c) => c.table === "contacts" && c.op === "insert");
    expect((insert?.payload as { user_id?: string }).user_id).toBe("auth-owner-1");
  });

  it("retries lookup after a unique-violation insert race", async () => {
    const { db } = fakeDb({
      contacts: [],
      ownerUserId: "auth-owner-1",
      insertError: { code: "23505" },
      retryContacts: [{ id: "raced", phone: "+60198765432", name: null }],
    });
    const id = await captureContact(db, integration, "conv-1", "Visitor", "60198765432");
    expect(id).toBe("raced");
  });

  it("returns null when the conversation link update fails", async () => {
    const { db } = fakeDb({
      contacts: [{ id: "c1", phone: "+60123456789", name: "Rahim" }],
      linkError: { code: "42501" },
    });
    const id = await captureContact(db, integration, "conv-1", "Test", "+60123456789");
    expect(id).toBeNull();
  });
});

describe("greeting-only fix (2026-12-29)", () => {
  it("findConversation is read-only: no thread -> null, no inserts", async () => {
    const { db, calls } = fakeDb({ conversation: null });
    const conv = await findConversation(db, integration, "visitor-1");
    expect(conv).toBeNull();
    expect(calls.some((c) => c.op === "insert")).toBe(false);
  });

  it("findConversation returns the returning visitor's thread", async () => {
    const { db } = fakeDb({
      conversation: { id: "conv-9", contact_id: "c9", display_name: "Rahim" },
    });
    const conv = await findConversation(db, integration, "visitor-1");
    expect(conv).toEqual({
      id: "conv-9", contactId: "c9", displayName: "Rahim", isNew: false,
    });
  });

  it("captureContact with null conversation only upserts the contact", async () => {
    const { db, calls } = fakeDb({
      contacts: [{ id: "c1", phone: "+60123456789", name: "Rahim" }],
    });
    const id = await captureContact(db, integration, null, "Rahim", "+60123456789");
    expect(id).toBe("c1");
    expect(calls.some((c) => c.table === "channel_conversations")).toBe(false);
  });
});
