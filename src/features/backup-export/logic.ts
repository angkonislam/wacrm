// [CUSTOM — Angkon's fork] Backup / Export (roadmap feature #9).
// Pure logic: secret stripping, export shape, CSV serialize/parse,
// import dedupe planning (dry-run), weekly-backup reminder.
// No I/O — unit-tested in logic.test.ts. Server routes live in
// src/app/api/backup/; UI in settings-panel.tsx.
//
// Why: Supabase free plan has NO automatic backups. This export is
// the safety net — one click, everything that matters, no secrets.

export const BACKUP_FORMAT = "wacrm-backup";
// [CUSTOM EDIT] v2: full backup now includes chat history
// (conversations/messages + channel threads). Import still
// accepts v1 files; chat rows are reference-only on import.
export const BACKUP_VERSION = 2;
/** Nudge when the last export is older than this (weekly routine). */
export const BACKUP_REMINDER_DAYS = 7;

/** Tables included in a full export (account-scoped server-side). */
export const EXPORT_TABLES = [
  "contacts",
  "tags",
  "contact_tags",
  "orders",
  "order_items",
  "order_payments",
  "products",
  "message_templates",
  "broadcasts",
  "automations",
  // [CUSTOM EDIT] Chat history — WhatsApp threads + messages and
  // channel (Facebook/Instagram/TikTok/Website/Email) threads +
  // messages. Account-scoped server-side; secret-named keys are
  // stripped like every other table.
  "conversations",
  "messages",
  "channel_conversations",
  "channel_messages",
] as const;
export type ExportTable = (typeof EXPORT_TABLES)[number];

/**
 * Keys that must NEVER leave the server in an export: WhatsApp/Meta
 * tokens, WooCommerce webhook secret, API keys, encryption material.
 * Matched case-insensitively anywhere in the row (nested too).
 */
const SECRET_KEY =
  /(token|secret|password|api[_-]?key|encryption|private[_-]?key|access[_-]?key|refresh|credential|authorization)/i;

export function isSecretKey(key: string): boolean {
  return SECRET_KEY.test(key);
}

/** Deep-copy a value with every secret-looking key removed. */
export function stripSecrets<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((v) => stripSecrets(v)) as T;
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (isSecretKey(k)) continue;
      out[k] = stripSecrets(v);
    }
    return out as T;
  }
  return value;
}

export type Row = Record<string, unknown>;

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  version: number;
  exported_at: string;
  account_id: string;
  counts: Record<string, number>;
  data: Partial<Record<ExportTable, Row[]>>;
  /** Explicit, so a human opening the file knows what is missing. */
  excluded: string[];
}

export function buildBackup(
  accountId: string,
  data: Partial<Record<ExportTable, Row[]>>,
  exportedAt = new Date(),
): BackupFile {
  const clean: Partial<Record<ExportTable, Row[]>> = {};
  const counts: Record<string, number> = {};
  for (const table of EXPORT_TABLES) {
    const rows = stripSecrets(data[table] ?? []);
    clean[table] = rows;
    counts[table] = rows.length;
  }
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exported_at: exportedAt.toISOString(),
    account_id: accountId,
    counts,
    data: clean,
    excluded: [
      "WhatsApp/Meta access tokens",
      "WooCommerce webhook secret",
      // [CUSTOM EDIT] Email inbox (Chatwoot-gap #5): email_settings
      // is never in the export table list; named here for clarity.
      "Email mailbox passwords and Resend secrets",
      "API keys and encryption keys",
      "Login passwords (never stored by the CRM)",
      // [CUSTOM EDIT] Message rows keep their media links, but the
      // media files themselves live in storage, not this export.
      "Chat media files (only their links are in the message rows)",
    ],
  };
}

export function backupFilename(kind: string, date = new Date()): string {
  const d = date.toISOString().slice(0, 10);
  const ext = kind === "full" ? "json" : "csv";
  return `miyardokan-crm-backup-${kind}-${d}.${ext}`;
}

/** True when no export yet, or the last one is >7 days old. */
export function backupDue(
  lastExportAt: string | null | undefined,
  now = new Date(),
): boolean {
  if (!lastExportAt) return true;
  const last = new Date(lastExportAt).getTime();
  if (Number.isNaN(last)) return true;
  return now.getTime() - last > BACKUP_REMINDER_DAYS * 24 * 60 * 60 * 1000;
}

// ----------------------------------------------------------------
// CSV — Excel-friendly: UTF-8 BOM (Bangla opens correctly in Excel),
// CRLF rows, RFC-4180 quoting.
// ----------------------------------------------------------------

export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const s =
    typeof value === "object" ? JSON.stringify(value) : String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function rowsToCsv(rows: Row[], columns?: string[]): string {
  const cols =
    columns ??
    Array.from(
      rows.reduce((set, r) => {
        Object.keys(r).forEach((k) => set.add(k));
        return set;
      }, new Set<string>()),
    );
  const lines = [
    cols.map(csvCell).join(","),
    ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(",")),
  ];
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}

/** Minimal RFC-4180 parser (quoted cells, embedded commas/newlines). */
export function parseCsv(text: string): Row[] {
  const src = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== "")) rows.push(row);
  if (rows.length === 0) return [];
  const headers = rows[0].map((h) => h.trim());
  return rows.slice(1).map((r) => {
    const out: Row = {};
    headers.forEach((h, i) => {
      out[h] = r[i] ?? "";
    });
    return out;
  });
}

// ----------------------------------------------------------------
// Import planning — dedupe + dry-run. Import NEVER deletes and
// never overwrites: existing rows are skipped, only new ones added.
// ----------------------------------------------------------------

export function normalizePhone(phone: unknown): string {
  return String(phone ?? "").replace(/\D/g, "");
}

export interface ImportPlan {
  /** Rows that would be inserted. */
  insert: Row[];
  /** Rows skipped because they already exist (or repeat in-file). */
  skipped: number;
  /** Rows skipped because they are unusable (e.g. no phone). */
  invalid: number;
}

function planByKey(
  incoming: Row[],
  existingKeys: Set<string>,
  keyOf: (r: Row) => string | null,
): ImportPlan {
  const seen = new Set(existingKeys);
  const insert: Row[] = [];
  let skipped = 0;
  let invalid = 0;
  for (const r of incoming) {
    const key = keyOf(r);
    if (!key) {
      invalid++;
    } else if (seen.has(key)) {
      skipped++;
    } else {
      seen.add(key);
      insert.push(r);
    }
  }
  return { insert, skipped, invalid };
}

export function planContactImport(
  incoming: Row[],
  existingPhones: Iterable<string>,
): ImportPlan {
  const existing = new Set(
    Array.from(existingPhones, (p) => normalizePhone(p)).filter(Boolean),
  );
  return planByKey(incoming, existing, (r) => {
    const p = normalizePhone(r.phone);
    return p.length >= 7 ? p : null;
  });
}

export function productKey(r: Row): string | null {
  const ext =
    r.external_source && r.external_id
      ? `ext:${String(r.external_source)}:${String(r.external_id)}`
      : null;
  if (ext) return ext;
  const sku = String(r.sku ?? "").trim().toLowerCase();
  if (sku) return `sku:${sku}`;
  const name = String(r.name ?? "").trim().toLowerCase();
  return name ? `name:${name}` : null;
}

export function planProductImport(
  incoming: Row[],
  existing: Row[],
): ImportPlan {
  const keys = new Set(
    existing.map(productKey).filter((k): k is string => Boolean(k)),
  );
  return planByKey(incoming, keys, productKey);
}

export function orderKey(r: Row): string | null {
  if (r.external_source && r.external_id) {
    return `ext:${String(r.external_source)}:${String(r.external_id)}`;
  }
  const num = String(r.order_number ?? "").trim().toUpperCase();
  return num ? `num:${num}` : null;
}

export function planOrderImport(
  incoming: Row[],
  existing: Row[],
): ImportPlan {
  const keys = new Set(
    existing.map(orderKey).filter((k): k is string => Boolean(k)),
  );
  return planByKey(incoming, keys, orderKey);
}

/** Parse an uploaded file's text into importable sections. */
export function parseImportFile(
  filename: string,
  text: string,
): { kind: "full" | "contacts" | "products" | "orders"; data: BackupFile["data"] } {
  if (/\.json$/i.test(filename)) {
    const parsed = JSON.parse(text) as Partial<BackupFile>;
    if (parsed.format !== BACKUP_FORMAT || !parsed.data) {
      throw new Error("not_a_backup_file");
    }
    return { kind: "full", data: stripSecrets(parsed.data) };
  }
  const rows = parseCsv(text);
  const lower = filename.toLowerCase();
  if (lower.includes("product")) return { kind: "products", data: { products: rows } };
  if (lower.includes("order")) return { kind: "orders", data: { orders: rows } };
  return { kind: "contacts", data: { contacts: rows } };
}

export function isMissingBackupTable(error: unknown): boolean {
  const e = error as { code?: string; message?: string } | null;
  if (!e) return false;
  return (
    e.code === "42P01" ||
    e.code === "PGRST205" ||
    /backup_exports/.test(e.message ?? "")
  );
}
