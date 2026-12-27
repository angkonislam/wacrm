// [CUSTOM — Angkon's fork]
// Reports API (Chatwoot-gap #4): aggregates existing tables for
// a date range — per-staff replies + first-response, channel
// volume/resolutions, orders/sales per currency, broadcast
// performance, CSAT. Viewer+ may read (reports are read-only).
// Pre-089 (preview): everything from existing data still works;
// CSAT returns pendingMigration and closed_at/sender_id fall
// back gracefully. See src/features/reports/README.md.

import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import {
  broadcastSummary,
  channelStats,
  csatSummary,
  durationStats,
  firstResponseEpisodes,
  isMissingCsatTable,
  isReportChannel,
  resolveRange,
  salesByCurrency,
  staffStats,
  type ReportChannel,
  type ReportConversation,
  type ReportMessage,
} from '@/features/reports/logic';

export const maxDuration = 60;

const PAGE = 1000;
/** Safety cap per table scan; `truncated` flags when hit. */
const MAX_ROWS = 50000;

type Row = Record<string, unknown>;

interface FetchResult {
  rows: Row[];
  truncated: boolean;
  missing: boolean;
}

/** Paginated fetch with a query builder callback. Missing
 *  table/column (pre-migration preview) returns missing=true. */
async function fetchPaged(
  build: (
    from: number,
    to: number
  ) => PromiseLike<{
    data: unknown;
    error: { message: string; code?: string } | null;
  }>
): Promise<FetchResult> {
  const rows: Row[] = [];
  for (let from = 0; from < MAX_ROWS; from += PAGE) {
    const { data, error } = await build(from, from + PAGE - 1);
    if (error) {
      if (isMissingCsatTable(error) || error.code === 'PGRST205') {
        return { rows, truncated: false, missing: true };
      }
      throw error;
    }
    const page = (data ?? []) as Row[];
    rows.push(...page);
    if (page.length < PAGE) return { rows, truncated: false, missing: false };
  }
  return { rows, truncated: true, missing: false };
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const strOrNull = (v: unknown): string | null =>
  typeof v === 'string' && v ? v : null;
const num = (v: unknown): number => Number(v) || 0;

export async function GET(request: Request) {
  try {
    const ctx = await getCurrentAccount(); // viewer+ (read-only)
    const url = new URL(request.url);
    const range = resolveRange(
      url.searchParams.get('preset'),
      url.searchParams.get('from'),
      url.searchParams.get('to')
    );
    const db: SupabaseClient = supabaseAdmin();
    const accountId = ctx.accountId;
    // Message window: 30d before range (turn-start context) to
    // 7d after (late first replies). Counts filter to range.
    const msgFrom = new Date(
      Date.parse(range.from) - 30 * 24 * 3600 * 1000
    ).toISOString();
    const msgTo = new Date(
      Date.parse(range.to) + 7 * 24 * 3600 * 1000
    ).toISOString();

    const [
      profiles,
      waConversations,
      channelConversations,
      waMessages,
      channelMessages,
      orders,
      payments,
      broadcasts,
      csatRequests,
      csatRatings,
      csatSettings,
    ] = await Promise.all([
      fetchPaged((from, to) =>
        db
          .from('profiles')
          .select('user_id, full_name, account_role')
          .eq('account_id', accountId)
          .range(from, to)
      ),
      // closed_at exists only after 089; retry without it below
      // when missing (handled by fallback fetch).
      fetchPaged((from, to) =>
        db
          .from('conversations')
          .select('id, status, created_at, closed_at')
          .eq('account_id', accountId)
          .order('created_at', { ascending: true })
          .range(from, to)
      ),
      fetchPaged((from, to) =>
        db
          .from('channel_conversations')
          .select('id, channel, status, created_at, closed_at')
          .eq('account_id', accountId)
          .order('created_at', { ascending: true })
          .range(from, to)
      ),
      fetchPaged((from, to) =>
        db
          .from('messages')
          .select(
            'conversation_id, sender_type, sender_id, status, created_at, conversations!inner(account_id)'
          )
          .eq('conversations.account_id', accountId)
          .gte('created_at', msgFrom)
          .lt('created_at', msgTo)
          .order('created_at', { ascending: true })
          .range(from, to)
      ),
      // sender_id on channel_messages exists only after 089.
      fetchPaged((from, to) =>
        db
          .from('channel_messages')
          .select(
            'conversation_id, channel, sender_type, sender_id, status, created_at'
          )
          .eq('account_id', accountId)
          .gte('created_at', msgFrom)
          .lt('created_at', msgTo)
          .order('created_at', { ascending: true })
          .range(from, to)
      ),
      fetchPaged((from, to) =>
        db
          .from('orders')
          .select('id, currency, status, total, created_at')
          .eq('account_id', accountId)
          .gte('created_at', range.from)
          .lt('created_at', range.to)
          .range(from, to)
      ),
      fetchPaged((from, to) =>
        db
          .from('order_payments')
          .select('order_id, kind, amount, paid_at')
          .eq('account_id', accountId)
          .gte('paid_at', range.from)
          .lt('paid_at', range.to)
          .range(from, to)
      ),
      fetchPaged((from, to) =>
        db
          .from('broadcasts')
          .select(
            'status, total_recipients, sent_count, delivered_count, read_count, replied_count, failed_count, created_at'
          )
          .eq('account_id', accountId)
          .gte('created_at', range.from)
          .lt('created_at', range.to)
          .range(from, to)
      ),
      fetchPaged((from, to) =>
        db
          .from('csat_requests')
          .select('id, channel, status, created_at')
          .eq('account_id', accountId)
          .gte('created_at', range.from)
          .lt('created_at', range.to)
          .range(from, to)
      ),
      fetchPaged((from, to) =>
        db
          .from('csat_ratings')
          .select('rating, comment, source, created_at, request_id')
          .eq('account_id', accountId)
          .gte('created_at', range.from)
          .lt('created_at', range.to)
          .range(from, to)
      ),
      fetchPaged((from, to) =>
        db
          .from('csat_settings')
          .select('auto_send_on_close')
          .eq('account_id', accountId)
          .range(from, to)
      ),
    ]);

    // Pre-089 fallbacks: re-fetch without the new columns so the
    // rest of the report still works in preview.
    let waConvs = waConversations;
    if (waConvs.missing) {
      waConvs = await fetchPaged((from, to) =>
        db
          .from('conversations')
          .select('id, status, created_at')
          .eq('account_id', accountId)
          .order('created_at', { ascending: true })
          .range(from, to)
      );
    }
    let chConvs = channelConversations;
    if (chConvs.missing) {
      chConvs = await fetchPaged((from, to) =>
        db
          .from('channel_conversations')
          .select('id, channel, status, created_at')
          .eq('account_id', accountId)
          .order('created_at', { ascending: true })
          .range(from, to)
      );
    }
    let chMsgs = channelMessages;
    if (chMsgs.missing) {
      chMsgs = await fetchPaged((from, to) =>
        db
          .from('channel_messages')
          .select('conversation_id, channel, sender_type, status, created_at')
          .eq('account_id', accountId)
          .gte('created_at', msgFrom)
          .lt('created_at', msgTo)
          .order('created_at', { ascending: true })
          .range(from, to)
      );
    }

    const conversations: ReportConversation[] = [
      ...waConvs.rows.map((r) => ({
        channel: 'whatsapp' as ReportChannel,
        status: str(r.status),
        createdAt: str(r.created_at),
        closedAt: strOrNull(r.closed_at),
      })),
      ...chConvs.rows
        .filter((r) => isReportChannel(r.channel))
        .map((r) => ({
          channel: r.channel as ReportChannel,
          status: str(r.status),
          createdAt: str(r.created_at),
          closedAt: strOrNull(r.closed_at),
        })),
    ];

    const messages: ReportMessage[] = [
      ...waMessages.rows.map((r) => ({
        conversationId: str(r.conversation_id),
        channel: 'whatsapp' as ReportChannel,
        senderType: str(r.sender_type),
        senderId: strOrNull(r.sender_id),
        status: str(r.status),
        createdAt: str(r.created_at),
      })),
      ...chMsgs.rows
        .filter((r) => isReportChannel(r.channel))
        .map((r) => ({
          conversationId: str(r.conversation_id),
          channel: r.channel as ReportChannel,
          senderType: str(r.sender_type),
          senderId: strOrNull(r.sender_id),
          status: str(r.status),
          createdAt: str(r.created_at),
        })),
    ];

    const episodes = firstResponseEpisodes(messages, range);
    const staffIds = profiles.rows.map((r) => str(r.user_id)).filter(Boolean);
    const names = new Map(
      profiles.rows.map((r) => [
        str(r.user_id),
        { name: str(r.full_name), role: str(r.account_role) },
      ])
    );

    // Payments carry no currency; join via their order. Orders
    // outside the range may still receive payments inside it, so
    // look up currencies for payment order ids not already known.
    const orderCurrency = new Map(
      orders.rows.map((r) => [str(r.id), str(r.currency)])
    );
    const unknownOrderIds = [
      ...new Set(
        payments.rows
          .map((r) => str(r.order_id))
          .filter((id) => id && !orderCurrency.has(id))
      ),
    ];
    for (let i = 0; i < unknownOrderIds.length; i += 200) {
      const { data } = await db
        .from('orders')
        .select('id, currency')
        .eq('account_id', accountId)
        .in('id', unknownOrderIds.slice(i, i + 200));
      for (const r of (data ?? []) as Row[]) {
        orderCurrency.set(str(r.id), str(r.currency));
      }
    }

    const csatPending = csatRequests.missing || csatRatings.missing;
    // Rating channel comes from its request (requests in range
    // may not cover ratings answered in range; look those up).
    const requestChannel = new Map(
      csatRequests.rows.map((r) => [str(r.id), str(r.channel)])
    );
    const unknownRequestIds = [
      ...new Set(
        csatRatings.rows
          .map((r) => str(r.request_id))
          .filter((id) => id && !requestChannel.has(id))
      ),
    ];
    if (!csatPending) {
      for (let i = 0; i < unknownRequestIds.length; i += 200) {
        const { data } = await db
          .from('csat_requests')
          .select('id, channel')
          .eq('account_id', accountId)
          .in('id', unknownRequestIds.slice(i, i + 200));
        for (const r of (data ?? []) as Row[]) {
          requestChannel.set(str(r.id), str(r.channel));
        }
      }
    }

    const truncated = [
      profiles,
      waConvs,
      chConvs,
      waMessages,
      chMsgs,
      orders,
      payments,
      broadcasts,
      csatRequests,
      csatRatings,
    ].some((f) => f.truncated);

    return NextResponse.json({
      range,
      truncated,
      staff: staffStats(messages, episodes, range, staffIds).map((s) => ({
        ...s,
        name: names.get(s.userId)?.name ?? null,
        role: names.get(s.userId)?.role ?? null,
      })),
      firstResponseOverall: durationStats(episodes.map((e) => e.minutes)),
      channels: channelStats(conversations, messages, range),
      sales: salesByCurrency(
        orders.rows.map((r) => ({
          currency: str(r.currency),
          status: str(r.status),
          total: num(r.total),
          createdAt: str(r.created_at),
        })),
        payments.rows.map((r) => ({
          currency: orderCurrency.get(str(r.order_id)) ?? 'USD',
          kind: str(r.kind),
          amount: num(r.amount),
          paidAt: str(r.paid_at),
        })),
        range
      ),
      broadcasts: broadcastSummary(
        broadcasts.rows.map((r) => ({
          status: str(r.status),
          totalRecipients: num(r.total_recipients),
          sentCount: num(r.sent_count),
          deliveredCount: num(r.delivered_count),
          readCount: num(r.read_count),
          repliedCount: num(r.replied_count),
          failedCount: num(r.failed_count),
          createdAt: str(r.created_at),
        })),
        range
      ),
      csat: csatPending
        ? null
        : csatSummary(
            csatRatings.rows.map((r) => ({
              rating: num(r.rating),
              comment: strOrNull(r.comment),
              channel: isReportChannel(requestChannel.get(str(r.request_id)))
                ? (requestChannel.get(str(r.request_id)) as ReportChannel)
                : 'whatsapp',
              source: str(r.source),
              createdAt: str(r.created_at),
            })),
            csatRequests.rows.length,
            range
          ),
      csatPendingMigration: csatPending,
      csatAutoSendOnClose:
        !csatSettings.missing &&
        csatSettings.rows[0]?.auto_send_on_close === true,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
