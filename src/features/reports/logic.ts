// [CUSTOM — Angkon's fork]
// Reports + CSAT pure logic (Chatwoot-gap #4). Everything here is
// computed from existing tables by the API route; this module
// only aggregates plain rows so it is unit-testable without a DB.
// See src/features/reports/README.md for definitions.

export const REPORT_CHANNELS = [
  'whatsapp',
  'facebook',
  'instagram',
  'tiktok',
  'website',
  'email', // [CUSTOM EDIT] audit: email was missing from reports
] as const;
export type ReportChannel = (typeof REPORT_CHANNELS)[number];

export function isReportChannel(value: unknown): value is ReportChannel {
  return (
    typeof value === 'string' &&
    (REPORT_CHANNELS as readonly string[]).includes(value)
  );
}

// ------------------------------------------------------------
// Date range
// ------------------------------------------------------------

export type RangePreset = 'today' | '7d' | '30d' | 'custom';

export interface DateRange {
  /** Inclusive start (ISO). */
  from: string;
  /** Exclusive end (ISO). */
  to: string;
}

/**
 * Resolve a preset/custom range. `today`/`7d`/`30d` are rolling
 * windows ending now (today = since local midnight of `now` in
 * the server's timezone — the API passes the client's offset via
 * explicit from/to for presets too; see reports-page). Custom
 * dates are `YYYY-MM-DD`, end date inclusive.
 */
export function resolveRange(
  preset: string | null,
  fromParam: string | null,
  toParam: string | null,
  now: Date = new Date()
): DateRange {
  const validIso = (v: string | null): v is string =>
    !!v && !Number.isNaN(Date.parse(v));
  if (validIso(fromParam) && validIso(toParam)) {
    const from = new Date(fromParam);
    const to = new Date(toParam);
    if (to > from) return { from: from.toISOString(), to: to.toISOString() };
  }
  const days = preset === 'today' ? 0 : preset === '7d' ? 7 : 30;
  const from = new Date(now);
  if (days === 0) from.setHours(0, 0, 0, 0);
  else from.setTime(now.getTime() - days * 24 * 60 * 60 * 1000);
  return { from: from.toISOString(), to: now.toISOString() };
}

export function inRange(
  iso: string | null | undefined,
  range: DateRange
): boolean {
  if (!iso) return false;
  const t = Date.parse(iso);
  return t >= Date.parse(range.from) && t < Date.parse(range.to);
}

// ------------------------------------------------------------
// Stats helpers
// ------------------------------------------------------------

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function average(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

export interface DurationStats {
  count: number;
  medianMinutes: number | null;
  avgMinutes: number | null;
}

export function durationStats(minutes: number[]): DurationStats {
  return {
    count: minutes.length,
    medianMinutes: median(minutes),
    avgMinutes: average(minutes),
  };
}

// ------------------------------------------------------------
// Messages / first response
// ------------------------------------------------------------

export interface ReportMessage {
  conversationId: string;
  channel: ReportChannel;
  /** 'customer' | 'agent' | 'bot' */
  senderType: string;
  /** Staff user id for agent messages; null = unknown (e.g.
   *  channel replies sent before migration 089 stamped it). */
  senderId: string | null;
  status: string;
  createdAt: string;
}

export interface FirstResponseEpisode {
  conversationId: string;
  channel: ReportChannel;
  askedAt: string;
  repliedAt: string;
  minutes: number;
  /** Staff member who replied (null = unknown). */
  senderId: string | null;
}

/**
 * First-response episodes: a customer message that STARTS a turn
 * (previous message in the conversation was not from the
 * customer, or it is the first message) paired with the next
 * human agent reply (bot replies and failed sends don't count).
 * Only episodes whose customer turn started inside `range` are
 * returned; the caller should pass some messages from before the
 * range (turn-start context) and after it (late replies) — those
 * only affect pairing, never the counts.
 */
export function firstResponseEpisodes(
  messages: ReportMessage[],
  range: DateRange
): FirstResponseEpisode[] {
  const byConversation = new Map<string, ReportMessage[]>();
  for (const m of messages) {
    const key = `${m.channel}:${m.conversationId}`;
    const list = byConversation.get(key) ?? [];
    list.push(m);
    byConversation.set(key, list);
  }
  const episodes: FirstResponseEpisode[] = [];
  for (const list of byConversation.values()) {
    const sorted = [...list].sort(
      (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)
    );
    for (let i = 0; i < sorted.length; i++) {
      const msg = sorted[i];
      if (msg.senderType !== 'customer') continue;
      const prev = sorted[i - 1];
      if (prev && prev.senderType === 'customer') continue; // same turn
      if (!inRange(msg.createdAt, range)) continue;
      const reply = sorted
        .slice(i + 1)
        .find((m) => m.senderType === 'agent' && m.status !== 'failed');
      if (!reply) continue;
      episodes.push({
        conversationId: msg.conversationId,
        channel: msg.channel,
        askedAt: msg.createdAt,
        repliedAt: reply.createdAt,
        minutes:
          (Date.parse(reply.createdAt) - Date.parse(msg.createdAt)) / 60000,
        senderId: reply.senderId,
      });
    }
  }
  return episodes;
}

export interface StaffStats {
  /** Staff user id, or 'unknown' for unattributed agent replies. */
  userId: string;
  replies: number;
  firstResponse: DurationStats;
}

/** Per-staff reply counts (agent messages inside range) merged
 *  with their first-response stats. Staff with zero replies in
 *  range are included when listed in `staffIds`. */
export function staffStats(
  messages: ReportMessage[],
  episodes: FirstResponseEpisode[],
  range: DateRange,
  staffIds: string[]
): StaffStats[] {
  const replies = new Map<string, number>();
  for (const id of staffIds) replies.set(id, 0);
  for (const m of messages) {
    if (m.senderType !== 'agent' || m.status === 'failed') continue;
    if (!inRange(m.createdAt, range)) continue;
    const key = m.senderId ?? 'unknown';
    replies.set(key, (replies.get(key) ?? 0) + 1);
  }
  const minutes = new Map<string, number[]>();
  for (const e of episodes) {
    const key = e.senderId ?? 'unknown';
    const list = minutes.get(key) ?? [];
    list.push(e.minutes);
    minutes.set(key, list);
  }
  return [...replies.entries()]
    .map(([userId, count]) => ({
      userId,
      replies: count,
      firstResponse: durationStats(minutes.get(userId) ?? []),
    }))
    .sort((a, b) => b.replies - a.replies);
}

// ------------------------------------------------------------
// Channel volume + resolutions
// ------------------------------------------------------------

export interface ReportConversation {
  channel: ReportChannel;
  status: string;
  createdAt: string;
  /** Migration 089 stamp; null for pre-089 closes / not closed. */
  closedAt: string | null;
}

export interface ChannelStats {
  channel: ReportChannel;
  conversationsStarted: number;
  inbound: number;
  outbound: number;
  /** Conversations whose closed_at falls in range (089+). */
  resolvedInRange: number;
  /** Current status snapshot (all conversations, not ranged). */
  statusCounts: { open: number; pending: number; closed: number };
}

export function channelStats(
  conversations: ReportConversation[],
  messages: ReportMessage[],
  range: DateRange
): ChannelStats[] {
  return REPORT_CHANNELS.map((channel) => {
    const convs = conversations.filter((c) => c.channel === channel);
    const msgs = messages.filter(
      (m) => m.channel === channel && inRange(m.createdAt, range)
    );
    const statusCounts = { open: 0, pending: 0, closed: 0 };
    for (const c of convs) {
      if (c.status === 'open') statusCounts.open++;
      else if (c.status === 'pending') statusCounts.pending++;
      else if (c.status === 'closed') statusCounts.closed++;
    }
    return {
      channel,
      conversationsStarted: convs.filter((c) => inRange(c.createdAt, range))
        .length,
      inbound: msgs.filter((m) => m.senderType === 'customer').length,
      outbound: msgs.filter((m) => m.senderType !== 'customer').length,
      resolvedInRange: convs.filter((c) => inRange(c.closedAt, range)).length,
      statusCounts,
    };
  });
}

// ------------------------------------------------------------
// Orders / sales (per currency — MYR and BDT never mixed)
// ------------------------------------------------------------

export interface ReportOrder {
  currency: string;
  status: string;
  total: number;
  createdAt: string;
}

export interface ReportPayment {
  currency: string;
  kind: string; // 'payment' | 'refund'
  amount: number;
  paidAt: string;
}

export interface CurrencySales {
  currency: string;
  orders: number;
  /** Sum of order totals created in range, excluding
   *  cancelled/returned. */
  salesTotal: number;
  delivered: number;
  cancelledOrReturned: number;
  /** Net collected (payments - refunds) with paid_at in range. */
  collectedNet: number;
}

export function salesByCurrency(
  orders: ReportOrder[],
  payments: ReportPayment[],
  range: DateRange
): CurrencySales[] {
  const byCurrency = new Map<string, CurrencySales>();
  const row = (currency: string): CurrencySales => {
    let r = byCurrency.get(currency);
    if (!r) {
      r = {
        currency,
        orders: 0,
        salesTotal: 0,
        delivered: 0,
        cancelledOrReturned: 0,
        collectedNet: 0,
      };
      byCurrency.set(currency, r);
    }
    return r;
  };
  for (const o of orders) {
    if (!inRange(o.createdAt, range)) continue;
    const r = row(o.currency);
    r.orders++;
    if (o.status === 'cancelled' || o.status === 'returned') {
      r.cancelledOrReturned++;
    } else {
      r.salesTotal += Number(o.total) || 0;
    }
    if (o.status === 'delivered') r.delivered++;
  }
  for (const p of payments) {
    if (!inRange(p.paidAt, range)) continue;
    const r = row(p.currency);
    r.collectedNet += (p.kind === 'refund' ? -1 : 1) * (Number(p.amount) || 0);
  }
  // MYR/BDT first (the shop's currencies), then alphabetical.
  const rank = (c: string) => (c === 'MYR' ? 0 : c === 'BDT' ? 1 : 2);
  return [...byCurrency.values()].sort(
    (a, b) =>
      rank(a.currency) - rank(b.currency) ||
      a.currency.localeCompare(b.currency)
  );
}

// ------------------------------------------------------------
// Broadcasts
// ------------------------------------------------------------

export interface ReportBroadcast {
  status: string;
  totalRecipients: number;
  sentCount: number;
  deliveredCount: number;
  readCount: number;
  repliedCount: number;
  failedCount: number;
  createdAt: string;
}

export interface BroadcastSummary {
  broadcasts: number;
  recipients: number;
  sent: number;
  delivered: number;
  read: number;
  replied: number;
  failed: number;
  /** delivered/sent, read/delivered, replied/delivered (0-1). */
  deliveryRate: number | null;
  readRate: number | null;
  replyRate: number | null;
}

export function broadcastSummary(
  broadcasts: ReportBroadcast[],
  range: DateRange
): BroadcastSummary {
  const rows = broadcasts.filter((b) => inRange(b.createdAt, range));
  const sum = (pick: (b: ReportBroadcast) => number) =>
    rows.reduce((s, b) => s + (Number(pick(b)) || 0), 0);
  const sent = sum((b) => b.sentCount);
  const delivered = sum((b) => b.deliveredCount);
  const read = sum((b) => b.readCount);
  const replied = sum((b) => b.repliedCount);
  const rate = (n: number, d: number) => (d > 0 ? n / d : null);
  return {
    broadcasts: rows.length,
    recipients: sum((b) => b.totalRecipients),
    sent,
    delivered,
    read,
    replied,
    failed: sum((b) => b.failedCount),
    deliveryRate: rate(delivered, sent),
    readRate: rate(read, delivered),
    replyRate: rate(replied, delivered),
  };
}

// ------------------------------------------------------------
// CSAT
// ------------------------------------------------------------

export interface ReportRating {
  rating: number;
  comment: string | null;
  channel: ReportChannel;
  source: string;
  createdAt: string;
}

export interface CsatSummary {
  requestsSent: number;
  responses: number;
  responseRate: number | null;
  average: number | null;
  /** Index 0 = 1 star … index 4 = 5 stars. */
  distribution: [number, number, number, number, number];
  recent: ReportRating[];
}

export function csatSummary(
  ratings: ReportRating[],
  requestsCreatedInRange: number,
  range: DateRange
): CsatSummary {
  const rows = ratings
    .filter((r) => inRange(r.createdAt, range))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const distribution: CsatSummary['distribution'] = [0, 0, 0, 0, 0];
  for (const r of rows) {
    if (r.rating >= 1 && r.rating <= 5) distribution[r.rating - 1]++;
  }
  return {
    requestsSent: requestsCreatedInRange,
    responses: rows.length,
    responseRate:
      requestsCreatedInRange > 0 ? rows.length / requestsCreatedInRange : null,
    average: average(rows.map((r) => r.rating)),
    distribution,
    recent: rows.slice(0, 10),
  };
}

/** Parse a keyword rating reply: exactly "1".."5" (also "5/5",
 *  "⭐5"? no — keep it unambiguous so normal chat numbers like
 *  quantities are only captured when a request is pending, and
 *  even then only a lone digit). Returns null otherwise. */
export function parseKeywordRating(
  text: string | null | undefined
): number | null {
  if (!text) return null;
  const trimmed = text.trim();
  const match = /^([1-5])(?:\s*\/\s*5)?$/.exec(trimmed);
  return match ? Number(match[1]) : null;
}

export type CsatTokenState = 'pending' | 'answered' | 'expired' | 'invalid';

/** One-time + expiry state for a rating token row. */
export function csatTokenState(
  request: { status: string; expiresAt: string } | null,
  now: Date = new Date()
): CsatTokenState {
  if (!request) return 'invalid';
  if (request.status === 'answered') return 'answered';
  if (
    request.status === 'expired' ||
    Date.parse(request.expiresAt) <= now.getTime()
  ) {
    return 'expired';
  }
  return 'pending';
}

export const CSAT_TOKEN_TTL_DAYS = 7;

/** Missing-table/column guard for the pre-089 preview state. */
export function isMissingCsatTable(error: unknown): boolean {
  const message =
    error && typeof error === 'object' && 'message' in error
      ? String((error as { message: unknown }).message)
      : String(error ?? '');
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String((error as { code: unknown }).code)
      : '';
  return /csat_|closed_at|sender_id|42P01|PGRST205|42703/.test(
    `${code} ${message}`
  );
}
