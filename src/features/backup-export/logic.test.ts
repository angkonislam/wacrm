// [CUSTOM — Angkon's fork] Backup / Export logic tests (roadmap #9).
import { describe, expect, it } from "vitest";
import {
  backupDue,
  backupFilename,
  buildBackup,
  parseCsv,
  parseImportFile,
  planContactImport,
  planOrderImport,
  planProductImport,
  rowsToCsv,
  stripSecrets,
} from "./logic";

describe("secret stripping", () => {
  it("removes tokens/secrets/keys at any depth, keeps data", () => {
    const out = stripSecrets({
      name: "Shop",
      access_token: "EAAB-secret",
      webhook_secret_encrypted: "cipher",
      nested: { api_key: "k", keep: 1, password: "p" },
      list: [{ refresh_token: "r", ok: true }],
    });
    const s = JSON.stringify(out);
    expect(s).not.toContain("EAAB-secret");
    expect(s).not.toContain("cipher");
    expect(out).toEqual({
      name: "Shop",
      nested: { keep: 1 },
      list: [{ ok: true }],
    });
  });

  it("full export contains no secret values and lists exclusions", () => {
    const file = buildBackup("acc-1", {
      contacts: [{ id: "c1", phone: "+60123456789", name: "রহিম" }],
      broadcasts: [{ id: "b1", name: "Promo", meta_access_token: "SECRET" }],
    });
    expect(JSON.stringify(file)).not.toContain("SECRET");
    expect(file.counts.contacts).toBe(1);
    expect(file.counts.orders).toBe(0);
    expect(file.excluded.length).toBeGreaterThan(0);
  });

  // [CUSTOM EDIT] Full backup includes chat history (v2), still
  // secret-stripped, and honestly lists media files as excluded.
  it("full export includes chat history without secrets", () => {
    const file = buildBackup("acc-1", {
      conversations: [{ id: "cv1", contact_id: "c1" }],
      messages: [
        { id: "m1", conversation_id: "cv1", content_text: "দাম কত?", verify_token: "SECRET" },
      ],
      channel_conversations: [{ id: "cc1", channel: "facebook" }],
      channel_messages: [{ id: "cm1", conversation_id: "cc1", content_text: "hi" }],
    });
    expect(file.version).toBe(2);
    expect(file.counts.conversations).toBe(1);
    expect(file.counts.messages).toBe(1);
    expect(file.counts.channel_conversations).toBe(1);
    expect(file.counts.channel_messages).toBe(1);
    expect(JSON.stringify(file)).not.toContain("SECRET");
    expect(file.excluded.join(" ")).toMatch(/media files/i);
  });
});

describe("CSV", () => {
  it("BOM + quoting round-trips Bangla, commas, quotes, newlines", () => {
    const csv = rowsToCsv([
      { name: "রহিম, উদ্দিন", note: 'বললো "হ্যাঁ"\nআবার', phone: "01712345678" },
    ]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const back = parseCsv(csv);
    expect(back).toEqual([
      { name: "রহিম, উদ্দিন", note: 'বললো "হ্যাঁ"\nআবার', phone: "01712345678" },
    ]);
  });
});

describe("import planning (dedupe + dry-run)", () => {
  it("contacts dedupe by normalized phone, invalid counted", () => {
    const plan = planContactImport(
      [
        { phone: "+60 12-345 6789", name: "Existing" },
        { phone: "01712345678", name: "New" },
        { phone: "01712345678", name: "Dupe in file" },
        { phone: "123", name: "Too short" },
        { name: "No phone" },
      ],
      ["60123456789"],
    );
    expect(plan.insert.map((r) => r.name)).toEqual(["New"]);
    expect(plan.skipped).toBe(2);
    expect(plan.invalid).toBe(2);
  });

  it("products dedupe by external id, then SKU, then name", () => {
    const plan = planProductImport(
      [
        { name: "A", sku: "SKU-1" },
        { name: "B", external_source: "woocommerce", external_id: "42" },
        { name: "C", sku: "NEW-1" },
        { name: "D" },
      ],
      [
        { name: "Old A", sku: "sku-1" },
        { name: "Old B", external_source: "woocommerce", external_id: "42" },
      ],
    );
    expect(plan.insert.map((r) => r.name)).toEqual(["C", "D"]);
    expect(plan.skipped).toBe(2);
  });

  it("orders dedupe by external id / order number", () => {
    const plan = planOrderImport(
      [
        { order_number: "ORD-000001" },
        { external_source: "woocommerce", external_id: "9", order_number: "ORD-000777" },
        { order_number: "ORD-000002" },
        { note: "no identity" },
      ],
      [
        { order_number: "ord-000001" },
        { external_source: "woocommerce", external_id: "9" },
      ],
    );
    expect(plan.insert).toHaveLength(1);
    expect(plan.skipped).toBe(2);
    expect(plan.invalid).toBe(1);
  });

  it("parses own JSON backup and CSV by filename, rejects other JSON", () => {
    const file = buildBackup("acc", { contacts: [{ phone: "01712345678" }] });
    const parsed = parseImportFile("backup.json", JSON.stringify(file));
    expect(parsed.kind).toBe("full");
    expect(parsed.data.contacts).toHaveLength(1);
    expect(parseImportFile("products.csv", "name,sku\nA,S1\n").kind).toBe("products");
    expect(parseImportFile("orders.csv", "order_number\nORD-1\n").kind).toBe("orders");
    expect(() => parseImportFile("x.json", "{}")).toThrow();
  });
});

describe("reminder + filename", () => {
  it("due when never exported or older than 7 days", () => {
    const now = new Date("2026-12-26T00:00:00Z");
    expect(backupDue(null, now)).toBe(true);
    expect(backupDue("2026-12-25T00:00:00Z", now)).toBe(false);
    expect(backupDue("2026-12-18T00:00:00Z", now)).toBe(true);
  });
  it("dated filename", () => {
    expect(backupFilename("full", new Date("2026-12-26T10:00:00Z"))).toBe(
      "miyardokan-crm-backup-full-2026-12-26.json",
    );
    expect(backupFilename("contacts", new Date("2026-12-26T10:00:00Z"))).toContain(".csv");
  });
});
