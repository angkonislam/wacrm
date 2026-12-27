// [CUSTOM — Angkon's fork]
// Automation Rules (Chatwoot-gap #3): business-hours away reply +
// cross-channel keyword auto-replies. Pure logic only — no I/O —
// so the settings "simulate" box, the server engine (engine.ts)
// and the tests all share one decision function. See README.md.

import { parseOptKeyword } from '@/features/opt-in-out/logic';

export type AutomationChannel =
  'whatsapp' | 'facebook' | 'instagram' | 'tiktok' | 'website';

export const AUTOMATION_CHANNELS: AutomationChannel[] = [
  'whatsapp',
  'facebook',
  'instagram',
  'tiktok',
  'website',
];

export type ChannelScope = 'all' | AutomationChannel;
export type MatchType = 'exact' | 'contains';

/** One weekday's hours. day: 0 = Sunday … 6 = Saturday (JS style).
 *  open === close (and enabled) means open 24 hours that day.
 *  close < open means overnight (e.g. 20:00 → 02:00 next day). */
export interface DayHours {
  day: number;
  enabled: boolean;
  open: string; // "HH:MM" 24h, in the account timezone
  close: string; // "HH:MM" 24h
}

export interface AutomationSettings {
  awayEnabled: boolean;
  timezone: string;
  hours: DayHours[];
  awayMessage: string;
  awayCooldownHours: number;
}

export interface KeywordRule {
  id: string;
  name: string;
  keywords: string[];
  matchType: MatchType;
  channelScope: ChannelScope;
  replyText: string;
  enabled: boolean;
  cooldownHours: number;
}

export const DEFAULT_TIMEZONE = 'Asia/Kuala_Lumpur';
export const DEFAULT_AWAY_MESSAGE =
  'আসসালামু আলাইকুম! এখন আমাদের অফিস বন্ধ আছে। অফিস খুললেই আমরা উত্তর দেবো ইনশাআল্লাহ। / Hello! We are closed right now and will reply when we reopen.';

export function defaultHours(): DayHours[] {
  return [0, 1, 2, 3, 4, 5, 6].map((day) => ({
    day,
    enabled: true,
    open: '09:00',
    close: '21:00',
  }));
}

export function defaultSettings(): AutomationSettings {
  return {
    awayEnabled: false,
    timezone: DEFAULT_TIMEZONE,
    hours: defaultHours(),
    awayMessage: DEFAULT_AWAY_MESSAGE,
    awayCooldownHours: 12,
  };
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isValidTime(value: unknown): value is string {
  return typeof value === 'string' && TIME_RE.test(value);
}

function toMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz.trim()) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Normalize any stored/posted hours value into exactly 7 entries
 *  (day 0–6). Invalid entries fall back to the default for that day. */
export function parseHours(raw: unknown): DayHours[] {
  const fallback = defaultHours();
  if (!Array.isArray(raw)) return fallback;
  return fallback.map((def) => {
    const found = raw.find(
      (e): e is Record<string, unknown> =>
        typeof e === 'object' &&
        e !== null &&
        (e as Record<string, unknown>).day === def.day
    );
    if (!found) return def;
    return {
      day: def.day,
      enabled: found.enabled !== false,
      open: isValidTime(found.open) ? found.open : def.open,
      close: isValidTime(found.close) ? found.close : def.close,
    };
  });
}

export function parseSettings(
  row: Record<string, unknown> | null | undefined
): AutomationSettings {
  const def = defaultSettings();
  if (!row) return def;
  return {
    awayEnabled: row.away_enabled === true,
    timezone: isValidTimeZone(row.timezone) ? row.timezone : def.timezone,
    hours: parseHours(row.hours),
    awayMessage:
      typeof row.away_message === 'string' && row.away_message.trim()
        ? row.away_message
        : def.awayMessage,
    awayCooldownHours: clampCooldown(
      row.away_cooldown_hours,
      def.awayCooldownHours
    ),
  };
}

export function clampCooldown(value: unknown, fallback = 12): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(168, Math.max(0, Math.round(n)));
}

/** Weekday (0=Sun) + minutes-after-midnight of `now` in `tz`. */
export function zonedDayMinutes(
  now: Date,
  tz: string
): { day: number; minutes: number } {
  const zone = isValidTimeZone(tz) ? tz : DEFAULT_TIMEZONE;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const days: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  const hour = Number(get('hour')) % 24;
  return {
    day: days[get('weekday')] ?? now.getUTCDay(),
    minutes: hour * 60 + Number(get('minute')),
  };
}

/**
 * Is the business open at `now`? Handles overnight spans: Friday
 * 20:00–02:00 is open Friday evening AND Saturday 00:00–02:00
 * (yesterday's entry spills over), even if Saturday is disabled.
 * open === close + enabled = open all day.
 */
export function isWithinBusinessHours(
  hours: DayHours[],
  timezone: string,
  now: Date = new Date()
): boolean {
  const normalized = parseHours(hours);
  const { day, minutes } = zonedDayMinutes(now, timezone);
  const today = normalized[day];
  const yesterday = normalized[(day + 6) % 7];

  if (yesterday.enabled) {
    const open = toMinutes(yesterday.open);
    const close = toMinutes(yesterday.close);
    if (close < open && minutes < close) return true; // overnight spill
  }
  if (!today.enabled) return false;
  const open = toMinutes(today.open);
  const close = toMinutes(today.close);
  if (open === close) return true; // 24h day
  if (open < close) return minutes >= open && minutes < close;
  return minutes >= open; // evening part of an overnight span
}

/** Lowercase, trim, collapse spaces, strip edge punctuation
 *  (incl. Bangla danda ।) so "Price!" exact-matches "price". */
export function normalizeMatchText(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/^[.!?।,;:()"']+|[.!?।,;:()"']+$/g, '')
    .trim();
}

export function keywordMatches(
  text: string,
  keyword: string,
  matchType: MatchType
): boolean {
  const haystack = normalizeMatchText(text);
  const needle = normalizeMatchText(keyword);
  if (!haystack || !needle) return false;
  return matchType === 'exact'
    ? haystack === needle
    : haystack.includes(needle);
}

export interface KeywordMatch {
  rule: KeywordRule;
  keyword: string;
}

/** First enabled rule (in the order given) whose scope covers the
 *  channel and any of whose keywords matches the message. */
export function matchKeywordRule(
  rules: KeywordRule[],
  text: string,
  channel: AutomationChannel
): KeywordMatch | null {
  if (!text.trim()) return null;
  for (const rule of rules) {
    if (!rule.enabled) continue;
    if (rule.channelScope !== 'all' && rule.channelScope !== channel) continue;
    for (const keyword of rule.keywords) {
      if (keywordMatches(text, keyword, rule.matchType)) {
        return { rule, keyword };
      }
    }
  }
  return null;
}

/** Free-form reply window per channel (hours). Website has none. */
export const REPLY_WINDOW_HOURS: Record<AutomationChannel, number | null> = {
  whatsapp: 24,
  facebook: 24,
  instagram: 24,
  tiktok: 48,
  website: null,
};

/**
 * May we send a free-form reply now? `lastCustomerMessageAt` is the
 * customer's latest inbound message (for a just-arrived webhook
 * message that is "now", so the window is open; a delayed/replayed
 * old message correctly fails). Unknown last-message time fails
 * closed on windowed channels — never send outside policy windows.
 */
export function isWithinReplyWindow(
  channel: AutomationChannel,
  lastCustomerMessageAt: string | Date | null | undefined,
  now: Date = new Date()
): boolean {
  const windowHours = REPLY_WINDOW_HOURS[channel];
  if (windowHours === null) return true;
  if (!lastCustomerMessageAt) return false;
  const last = new Date(lastCustomerMessageAt).getTime();
  if (Number.isNaN(last)) return false;
  return now.getTime() - last <= windowHours * 60 * 60 * 1000;
}

export function isCooldownActive(
  lastSentAt: string | Date | null | undefined,
  cooldownHours: number,
  now: Date = new Date()
): boolean {
  if (!lastSentAt || cooldownHours <= 0) return false;
  const last = new Date(lastSentAt).getTime();
  if (Number.isNaN(last)) return false;
  return now.getTime() - last < cooldownHours * 60 * 60 * 1000;
}

export type AutomationDecision =
  | {
      action: 'keyword';
      reason: 'keyword_match';
      rule: KeywordRule;
      keyword: string;
      replyText: string;
      withinHours: boolean;
    }
  | {
      action: 'away';
      reason: 'outside_hours';
      replyText: string;
      withinHours: false;
    }
  | {
      action: 'none';
      reason:
        | 'echo'
        | 'opt_keyword'
        | 'opted_out'
        | 'outside_window'
        | 'inside_hours'
        | 'away_disabled'
        | 'no_match';
      withinHours: boolean;
    };

export interface DecideInput {
  settings: AutomationSettings;
  rules: KeywordRule[];
  channel: AutomationChannel;
  text: string;
  now?: Date;
  lastCustomerMessageAt?: string | Date | null;
  /** Contact marketing_opt_in === 'opted_out' (roadmap #6). */
  optedOut?: boolean;
  /** Own/echo message (page's own send reflected back) — never reply. */
  isEcho?: boolean;
}

/**
 * The one decision function. Precedence: echo/opt-out/window gates
 * first, then a matching keyword rule (specific answer beats the
 * generic away message), then the away reply outside hours.
 * Cooldown is NOT decided here — the server engine claims it
 * atomically in the DB (see engine.ts); simulate shows this part.
 */
export function decideAutomation(input: DecideInput): AutomationDecision {
  const now = input.now ?? new Date();
  const withinHours = isWithinBusinessHours(
    input.settings.hours,
    input.settings.timezone,
    now
  );
  if (input.isEcho) return { action: 'none', reason: 'echo', withinHours };
  // STOP/START-style whole messages are handled by opt-in-out
  // (roadmap #6) and must never also trigger an auto-reply.
  if (parseOptKeyword(input.text)) {
    return { action: 'none', reason: 'opt_keyword', withinHours };
  }
  if (input.optedOut)
    return { action: 'none', reason: 'opted_out', withinHours };
  if (
    !isWithinReplyWindow(input.channel, input.lastCustomerMessageAt ?? now, now)
  ) {
    return { action: 'none', reason: 'outside_window', withinHours };
  }
  const match = matchKeywordRule(input.rules, input.text, input.channel);
  if (match && match.rule.replyText.trim()) {
    return {
      action: 'keyword',
      reason: 'keyword_match',
      rule: match.rule,
      keyword: match.keyword,
      replyText: match.rule.replyText,
      withinHours,
    };
  }
  if (!withinHours) {
    if (input.settings.awayEnabled && input.settings.awayMessage.trim()) {
      return {
        action: 'away',
        reason: 'outside_hours',
        replyText: input.settings.awayMessage,
        withinHours: false,
      };
    }
    return { action: 'none', reason: 'away_disabled', withinHours };
  }
  return { action: 'none', reason: 'inside_hours', withinHours };
}

// ------------------------------------------------------------
// Input validation (API + UI share these)
// ------------------------------------------------------------

export function parseKeywords(raw: unknown): string[] {
  const list = Array.isArray(raw)
    ? raw.map((v) => String(v))
    : typeof raw === 'string'
      ? raw.split(/[,\n]/)
      : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const keyword = item.trim().slice(0, 80);
    const key = normalizeMatchText(keyword);
    if (!keyword || !key || seen.has(key)) continue;
    seen.add(key);
    out.push(keyword);
    if (out.length >= 20) break;
  }
  return out;
}

export type Validation<T> =
  { ok: true; value: T } | { ok: false; error: string };

export function validateSettingsInput(
  body: Record<string, unknown>
): Validation<AutomationSettings> {
  const timezone = body.timezone;
  if (!isValidTimeZone(timezone))
    return { ok: false, error: 'invalid_timezone' };
  const awayMessage =
    typeof body.awayMessage === 'string' ? body.awayMessage.trim() : '';
  if (awayMessage.length > 2000)
    return { ok: false, error: 'away_message_too_long' };
  if (body.awayEnabled === true && !awayMessage) {
    return { ok: false, error: 'away_message_required' };
  }
  // Reject malformed times instead of silently defaulting them.
  if (Array.isArray(body.hours)) {
    for (const entry of body.hours) {
      if (typeof entry !== 'object' || entry === null) {
        return { ok: false, error: 'invalid_hours' };
      }
      const e = entry as Record<string, unknown>;
      if (!isValidTime(e.open) || !isValidTime(e.close)) {
        return { ok: false, error: 'invalid_hours' };
      }
    }
  }
  return {
    ok: true,
    value: {
      awayEnabled: body.awayEnabled === true,
      timezone,
      hours: parseHours(body.hours),
      awayMessage: awayMessage || DEFAULT_AWAY_MESSAGE,
      awayCooldownHours: clampCooldown(body.awayCooldownHours),
    },
  };
}

export interface RuleInput {
  name: string;
  keywords: string[];
  matchType: MatchType;
  channelScope: ChannelScope;
  replyText: string;
  enabled: boolean;
  cooldownHours: number;
}

export function validateRuleInput(
  body: Record<string, unknown>
): Validation<RuleInput> {
  const keywords = parseKeywords(body.keywords);
  if (keywords.length === 0) return { ok: false, error: 'keywords_required' };
  const replyText =
    typeof body.replyText === 'string' ? body.replyText.trim() : '';
  if (!replyText) return { ok: false, error: 'reply_required' };
  if (replyText.length > 2000) return { ok: false, error: 'reply_too_long' };
  const matchType = body.matchType === 'exact' ? 'exact' : 'contains';
  const scopeRaw =
    typeof body.channelScope === 'string' ? body.channelScope : 'all';
  const channelScope: ChannelScope =
    scopeRaw === 'all' || (AUTOMATION_CHANNELS as string[]).includes(scopeRaw)
      ? (scopeRaw as ChannelScope)
      : 'all';
  const name =
    typeof body.name === 'string' && body.name.trim()
      ? body.name.trim().slice(0, 80)
      : keywords[0];
  return {
    ok: true,
    value: {
      name,
      keywords,
      matchType,
      channelScope,
      replyText,
      enabled: body.enabled !== false,
      cooldownHours: clampCooldown(body.cooldownHours),
    },
  };
}

export function rowToRule(row: Record<string, unknown>): KeywordRule {
  const scope = String(row.channel_scope ?? 'all');
  return {
    id: String(row.id),
    name: typeof row.name === 'string' ? row.name : '',
    keywords: parseKeywords(row.keywords),
    matchType: row.match_type === 'exact' ? 'exact' : 'contains',
    channelScope:
      scope === 'all' || (AUTOMATION_CHANNELS as string[]).includes(scope)
        ? (scope as ChannelScope)
        : 'all',
    replyText: typeof row.reply_text === 'string' ? row.reply_text : '',
    enabled: row.enabled !== false,
    cooldownHours: clampCooldown(row.cooldown_hours),
  };
}

/** Migration 088 not applied yet (PR preview shares the live DB,
 *  which only gets 088 on merge) — degrade gracefully. */
export function isMissingAutomationTable(error: unknown): boolean {
  const message =
    typeof error === 'object' && error !== null && 'message' in error
      ? String((error as { message?: unknown }).message ?? '')
      : String(error ?? '');
  return /automation_settings|automation_keyword_rules|automation_reply_state|42P01|PGRST205/.test(
    message
  );
}
