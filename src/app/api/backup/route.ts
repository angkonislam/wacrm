// [CUSTOM — Angkon's fork] Backup / Export API (roadmap #9).
// Owner/admin only. GET = last-export status for the reminder.
// POST { kind } = download: "full" JSON backup (business data +
// chat history — see collect()), or CSV for
// contacts / orders / products / payments. Generation is
// server-side and account-scoped; secrets are stripped by
// buildBackup/stripSecrets and secret-bearing tables
// (whatsapp_config, woocommerce_integrations, api_keys) are never
// read at all. See src/features/backup-export/README.md.

import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import {
  backupDue,
  backupFilename,
  buildBackup,
  isMissingBackupTable,
  rowsToCsv,
  stripSecrets,
  type ExportTable,
  type Row,
} from "@/features/backup-export/logic";

export const maxDuration = 60;

const PAGE = 1000;

/** Fetch every row of an account-scoped table, paginated. */
async function fetchAll(
  table: string,
  accountId: string,
): Promise<Row[]> {
  const db = supabaseAdmin();
  const rows: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from(table)
      .select("*")
      .eq("account_id", accountId)
      .order("created_at", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) {
      // A table whose migration has not applied yet (pre-merge
      // preview) exports as empty instead of crashing.
      if (error.code === "42P01" || error.code === "PGRST205") return rows;
      throw error;
    }
    rows.push(...((data ?? []) as Row[]));
    if (!data || data.length < PAGE) return rows;
  }
}

/** Rows linked through a parent id list (order_items, contact_tags). */
async function fetchByParents(
  table: string,
  column: string,
  ids: string[],
  // [CUSTOM EDIT] Chat messages paginate in created_at order so
  // range pages cannot repeat/skip rows between requests.
  orderByCreatedAt = false,
): Promise<Row[]> {
  const db = supabaseAdmin();
  const rows: Row[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    for (let from = 0; ; from += PAGE) {
      let query = db.from(table).select("*").in(column, chunk);
      if (orderByCreatedAt) {
        query = query.order("created_at", { ascending: true });
      }
      const { data, error } = await query.range(from, from + PAGE - 1);
      if (error) {
        if (error.code === "42P01" || error.code === "PGRST205") return rows;
        throw error;
      }
      rows.push(...((data ?? []) as Row[]));
      if (!data || data.length < PAGE) break;
    }
  }
  return rows;
}

// [CUSTOM EDIT] Chat history is fetched only for the full JSON
// backup — CSV downloads should not page through every message.
async function collect(accountId: string, includeChat: boolean) {
  const [
    contacts,
    tags,
    orders,
    payments,
    products,
    templates,
    broadcasts,
    automations,
    // [CUSTOM EDIT] Chat history (account-scoped tables).
    conversations,
    channelConversations,
    channelMessages,
  ] = await Promise.all([
    fetchAll("contacts", accountId),
    fetchAll("tags", accountId),
    fetchAll("orders", accountId),
    fetchAll("order_payments", accountId),
    fetchAll("products", accountId),
    fetchAll("message_templates", accountId),
    fetchAll("broadcasts", accountId),
    fetchAll("automations", accountId),
    includeChat ? fetchAll("conversations", accountId) : Promise.resolve([]),
    includeChat
      ? fetchAll("channel_conversations", accountId)
      : Promise.resolve([]),
    includeChat ? fetchAll("channel_messages", accountId) : Promise.resolve([]),
  ]);
  const [orderItems, contactTags, messages] = await Promise.all([
    fetchByParents("order_items", "order_id", orders.map((o) => String(o.id))),
    fetchByParents("contact_tags", "contact_id", contacts.map((c) => String(c.id))),
    // [CUSTOM EDIT] WhatsApp messages have no account_id column —
    // scope through this account's conversation ids only.
    fetchByParents(
      "messages",
      "conversation_id",
      conversations.map((c) => String(c.id)),
      true,
    ),
  ]);
  const data: Partial<Record<ExportTable, Row[]>> = {
    contacts,
    tags,
    contact_tags: contactTags,
    orders,
    order_items: orderItems,
    order_payments: payments,
    products,
    message_templates: templates,
    broadcasts,
    automations,
    // [CUSTOM EDIT] Chat history.
    conversations,
    messages,
    channel_conversations: channelConversations,
    channel_messages: channelMessages,
  };
  return data;
}

async function recordExport(
  accountId: string,
  userId: string,
  kind: string,
  counts: Record<string, number>,
) {
  const { error } = await supabaseAdmin()
    .from("backup_exports")
    .upsert(
      {
        account_id: accountId,
        last_export_at: new Date().toISOString(),
        last_export_kind: kind,
        last_export_counts: counts,
        created_by: userId,
      },
      { onConflict: "account_id" },
    );
  // Pre-merge preview: migration 081 not applied yet — the export
  // itself still succeeds, only the reminder stamp is skipped.
  if (error && !isMissingBackupTable(error)) throw error;
}

export async function GET() {
  try {
    const ctx = await requireRole("admin");
    const { data, error } = await supabaseAdmin()
      .from("backup_exports")
      .select("last_export_at, last_export_kind, last_export_counts")
      .eq("account_id", ctx.accountId)
      .maybeSingle();
    if (error) {
      if (isMissingBackupTable(error)) {
        return NextResponse.json({
          pendingMigration: true,
          lastExportAt: null,
          due: true,
        });
      }
      throw error;
    }
    const lastExportAt = (data?.last_export_at as string | null) ?? null;
    return NextResponse.json({
      pendingMigration: false,
      lastExportAt,
      lastExportKind: data?.last_export_kind ?? null,
      due: backupDue(lastExportAt),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

const CSV_KINDS: Record<string, ExportTable> = {
  contacts: "contacts",
  orders: "orders",
  products: "products",
  payments: "order_payments",
};

export async function POST(request: Request) {
  try {
    const ctx = await requireRole("admin");
    const body = (await request.json().catch(() => ({}))) as {
      kind?: string;
    };
    const kind = body.kind ?? "full";
    const data = await collect(ctx.accountId, kind === "full");

    if (kind === "full") {
      const file = buildBackup(ctx.accountId, data);
      await recordExport(ctx.accountId, ctx.userId, kind, file.counts);
      return new NextResponse(JSON.stringify(file, null, 2), {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="${backupFilename(kind)}"`,
        },
      });
    }

    const table = CSV_KINDS[kind];
    if (!table) {
      return NextResponse.json({ error: "unknown_kind" }, { status: 400 });
    }
    const rows = stripSecrets(data[table] ?? []);
    await recordExport(ctx.accountId, ctx.userId, kind, {
      [table]: rows.length,
    });
    return new NextResponse(rowsToCsv(rows), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${backupFilename(kind)}"`,
      },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
