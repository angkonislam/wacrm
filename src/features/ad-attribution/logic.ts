// [CUSTOM — Angkon's fork] Ad Attribution.
// Pure logic: UTM/click-id parsing + sanitizing, first-touch rule,
// WooCommerce order-meta parsing, report aggregation (delivered
// revenue / ROAS per currency — MYR and BDT are NEVER mixed) and
// CSV building. No DB, no network — unit-tested in logic.test.ts.
//
// Privacy: first-party only. Capture happens on Angkon's own site
// (website chat widget), his own WooCommerce orders, staff-entered
// campaign tags and comment-to-DM rule tags. No cross-site
// tracking, no third-party cookies, no fingerprinting.

export interface Attribution {
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_content?: string;
  utm_term?: string;
  fbclid?: string;
  gclid?: string;
  ttclid?: string;
  /** Landing page (origin + path; non-attribution query stripped). */
  landing_page?: string;
  referrer?: string;
  /** Where the touch was captured: website|woocommerce|manual|facebook|instagram. */
  captured_via?: string;
  captured_at?: string;
}

const VALUE_KEYS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
  'fbclid',
  'gclid',
  'ttclid',
] as const;

const MAX_VALUE = 200;
const MAX_URL = 1000;

/** Trim, strip control chars, cap length. Empty/garbage -> undefined. */
export function sanitizeAttributionValue(raw: unknown): string | undefined {
  if (typeof raw !== 'string' && typeof raw !== 'number') return undefined;
  const cleaned = String(raw)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_VALUE);
  return cleaned || undefined;
}

/**
 * Only http(s) URLs survive, and the query string is dropped except
 * attribution params — a landing URL must never smuggle tokens or
 * personal data (e.g. ?email=…) into the CRM.
 */
export function sanitizeAttributionUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
    const kept = new URLSearchParams();
    for (const key of VALUE_KEYS) {
      const value = url.searchParams.get(key);
      if (value) kept.set(key, value.slice(0, MAX_VALUE));
    }
    url.search = kept.toString();
    url.hash = '';
    url.username = '';
    url.password = '';
    return url.toString().slice(0, MAX_URL);
  } catch {
    return undefined;
  }
}

/** True when at least one attribution signal is present. */
export function hasAttribution(a: Attribution | null | undefined): boolean {
  if (!a) return false;
  return VALUE_KEYS.some((key) => Boolean(a[key]));
}

/**
 * Parse an untrusted attribution object (widget payload, JSONB row,
 * manual input). Unknown keys dropped, everything sanitized.
 * Returns null when nothing usable remains.
 */
export function parseAttributionInput(raw: unknown): Attribution | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const out: Attribution = {};
  for (const key of VALUE_KEYS) {
    const value = sanitizeAttributionValue(obj[key]);
    if (value) out[key] = value;
  }
  const landing = sanitizeAttributionUrl(obj.landing_page ?? obj.landingPage);
  if (landing) out.landing_page = landing;
  const referrer = sanitizeAttributionUrl(obj.referrer);
  if (referrer) out.referrer = referrer;
  const via = sanitizeAttributionValue(obj.captured_via ?? obj.capturedVia);
  if (via) out.captured_via = via.slice(0, 40);
  const at = sanitizeAttributionValue(obj.captured_at ?? obj.capturedAt);
  if (at && !Number.isNaN(Date.parse(at))) {
    out.captured_at = new Date(at).toISOString();
  }
  return hasAttribution(out) ? out : null;
}

/**
 * Parse UTM + click ids from a landing URL (website widget session).
 * Returns null when the URL carries no attribution signal at all —
 * a plain direct visit is not a "touch" worth storing.
 */
export function parseAttributionFromUrl(
  rawUrl: unknown,
  referrer?: unknown,
  capturedAt?: string
): Attribution | null {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  const out: Attribution = {};
  for (const key of VALUE_KEYS) {
    const value = sanitizeAttributionValue(url.searchParams.get(key));
    if (value) out[key] = value;
  }
  if (!hasAttribution(out)) return null;
  out.landing_page = sanitizeAttributionUrl(rawUrl);
  const ref = sanitizeAttributionUrl(referrer);
  if (ref) out.referrer = ref;
  out.captured_via = 'website';
  out.captured_at = capturedAt ?? new Date().toISOString();
  return out;
}

/**
 * First-touch rule: an existing meaningful attribution is NEVER
 * overwritten by a later touch. Only an empty slot takes the new
 * value. (Contacts keep their first touch forever; orders snapshot
 * the touch at order time separately.)
 */
export function mergeFirstTouch(
  existing: Attribution | null | undefined,
  incoming: Attribution | null | undefined
): Attribution | null {
  const current = parseAttributionInput(existing);
  if (current) return current;
  return parseAttributionInput(incoming);
}

/** Staff-entered campaign tag (manual contact/order, rule tag). */
export function manualCampaignAttribution(
  campaign: unknown,
  via: string,
  source?: string,
  medium?: string
): Attribution | null {
  const tag = sanitizeAttributionValue(campaign);
  if (!tag) return null;
  return {
    utm_campaign: tag,
    utm_source: sanitizeAttributionValue(source) ?? 'manual',
    utm_medium: sanitizeAttributionValue(medium) ?? 'manual',
    captured_via: via,
    captured_at: new Date().toISOString(),
  };
}

// ----------------------------------------------------------------
// WooCommerce order meta (defensive: every plugin writes its own
// keys; unknown shapes are ignored, never thrown on).
//   * WooCommerce Order Attribution (core 8.5+):
//     _wc_order_attribution_utm_source / _utm_medium /
//     _utm_campaign / _utm_content / _utm_term,
//     _wc_order_attribution_referrer,
//     _wc_order_attribution_session_entry (landing),
//     _wc_order_attribution_source_type (fallback source)
//   * UTM-capture plugins: _utm_source, utm_source, _fbclid, …
// ----------------------------------------------------------------

const WOO_META_MAP: Record<string, keyof Attribution> = {
  _wc_order_attribution_utm_source: 'utm_source',
  _wc_order_attribution_utm_medium: 'utm_medium',
  _wc_order_attribution_utm_campaign: 'utm_campaign',
  _wc_order_attribution_utm_content: 'utm_content',
  _wc_order_attribution_utm_term: 'utm_term',
  _wc_order_attribution_referrer: 'referrer',
  _wc_order_attribution_session_entry: 'landing_page',
  _utm_source: 'utm_source',
  utm_source: 'utm_source',
  _utm_medium: 'utm_medium',
  utm_medium: 'utm_medium',
  _utm_campaign: 'utm_campaign',
  utm_campaign: 'utm_campaign',
  _utm_content: 'utm_content',
  utm_content: 'utm_content',
  _utm_term: 'utm_term',
  utm_term: 'utm_term',
  _fbclid: 'fbclid',
  fbclid: 'fbclid',
  _gclid: 'gclid',
  gclid: 'gclid',
  _ttclid: 'ttclid',
  ttclid: 'ttclid',
  _landing_page: 'landing_page',
  landing_page: 'landing_page',
  _referrer: 'referrer',
  referrer: 'referrer',
};

export function parseWooAttribution(payload: unknown): Attribution | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return null;
  }
  const p = payload as Record<string, unknown>;
  const meta = Array.isArray(p.meta_data) ? p.meta_data : [];
  const out: Attribution = {};
  let sourceType: string | undefined;
  for (const entry of meta) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const e = entry as Record<string, unknown>;
    const key = typeof e.key === 'string' ? e.key.trim().toLowerCase() : '';
    if (!key) continue;
    // Meta values are usually strings; numbers are fine, objects /
    // arrays (serialized plugin blobs) are skipped defensively.
    const rawValue =
      typeof e.value === 'string' || typeof e.value === 'number'
        ? e.value
        : undefined;
    if (rawValue === undefined) continue;
    if (key === '_wc_order_attribution_source_type') {
      sourceType = sanitizeAttributionValue(rawValue);
      continue;
    }
    const field = WOO_META_MAP[key];
    if (!field || out[field]) continue; // first writer wins
    if (field === 'landing_page' || field === 'referrer') {
      const url = sanitizeAttributionUrl(String(rawValue));
      if (url) out[field] = url;
    } else {
      const value = sanitizeAttributionValue(rawValue);
      if (value) out[field] = value;
    }
  }
  // "organic"/"referral"/"typein" alone is not a campaign touch;
  // only use source_type as a fallback when real UTM/click data
  // exists but utm_source itself is missing.
  if (!out.utm_source && sourceType && hasAttribution(out)) {
    out.utm_source = sourceType;
  }
  if (!hasAttribution(out)) return null;
  out.captured_via = 'woocommerce';
  out.captured_at = new Date().toISOString();
  return out;
}

/** True when an error means migration 094 has not applied yet. */
export function isMissingAttribution(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { code?: string; message?: string };
  if (e.code === '42P01' || e.code === 'PGRST205' || e.code === '42703') {
    return true;
  }
  const msg = (e.message ?? '').toLowerCase();
  return (
    (msg.includes('attribution') ||
      msg.includes('ad_spend') ||
      msg.includes('campaign_tag')) &&
    (msg.includes('does not exist') ||
      msg.includes('could not find') ||
      msg.includes('schema cache'))
  );
}

// ----------------------------------------------------------------
// Report aggregation
// ----------------------------------------------------------------

export type AttributionDimension = 'campaign' | 'source' | 'medium';

export interface AttributionOrder {
  status: string;
  currency: string;
  total: number;
  created_at: string;
  attribution: Attribution | null;
}

export interface AdSpendEntry {
  id?: string;
  campaign: string;
  period_start: string; // YYYY-MM-DD
  period_end: string; // YYYY-MM-DD
  amount: number;
  currency: string;
}

export interface AttributionRow {
  /** Dimension value, e.g. campaign name; "(unattributed)" bucket. */
  key: string;
  currency: string;
  orders: number;
  /** confirmed + shipped + delivered (ever confirmed). */
  confirmed: number;
  delivered: number;
  cancelled: number;
  returned: number;
  cancelledReturned: number;
  /** Delivered orders only — cancelled/returned never count. */
  deliveredRevenue: number;
  /** confirmed / orders (0..1). */
  confirmationRate: number;
  /** returned / (delivered + returned) (0..1). */
  returnRate: number;
  /** Manual ad spend for this campaign+currency; campaign view only. */
  spend: number | null;
  /** spend / delivered; null when no spend or no deliveries. */
  costPerDelivered: number | null;
  /** deliveredRevenue / spend; null when no spend entered. */
  roas: number | null;
}

export const UNATTRIBUTED = '(unattributed)';

function dimensionValue(
  attribution: Attribution | null,
  dimension: AttributionDimension
): string {
  const a = parseAttributionInput(attribution);
  if (!a) return UNATTRIBUTED;
  const value =
    dimension === 'campaign'
      ? a.utm_campaign
      : dimension === 'source'
        ? a.utm_source
        : a.utm_medium;
  return value?.trim() || UNATTRIBUTED;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Aggregate orders by campaign/source/medium, one row per
 * dimension value AND currency (MYR/BDT never mixed). Ad spend is
 * campaign-level, so spend / cost-per-delivered / ROAS are only
 * attached in the campaign view (attaching it to source/medium rows
 * would double-count). Spend counts when its period overlaps the
 * selected range (full amount — periods are entered per campaign,
 * not prorated; see README).
 */
export function aggregateAttribution(
  orders: AttributionOrder[],
  spend: AdSpendEntry[],
  dimension: AttributionDimension,
  range?: { from: string; to: string } | null
): AttributionRow[] {
  const rows = new Map<string, AttributionRow>();
  const inRange = (iso: string) => {
    if (!range) return true;
    const day = iso.slice(0, 10);
    return day >= range.from && day <= range.to;
  };

  for (const order of orders) {
    if (!inRange(order.created_at)) continue;
    const key = dimensionValue(order.attribution, dimension);
    const currency = (order.currency || 'USD').toUpperCase();
    const mapKey = `${key.toLowerCase()}\u0000${currency}`;
    let row = rows.get(mapKey);
    if (!row) {
      row = {
        key,
        currency,
        orders: 0,
        confirmed: 0,
        delivered: 0,
        cancelled: 0,
        returned: 0,
        cancelledReturned: 0,
        deliveredRevenue: 0,
        confirmationRate: 0,
        returnRate: 0,
        spend: null,
        costPerDelivered: null,
        roas: null,
      };
      rows.set(mapKey, row);
    }
    row.orders += 1;
    if (
      order.status === 'confirmed' ||
      order.status === 'shipped' ||
      order.status === 'delivered'
    ) {
      row.confirmed += 1;
    }
    if (order.status === 'delivered') {
      row.delivered += 1;
      row.deliveredRevenue = round2(
        row.deliveredRevenue + (Number(order.total) || 0)
      );
    }
    if (order.status === 'cancelled') row.cancelled += 1;
    if (order.status === 'returned') row.returned += 1;
  }

  // Spend-only campaigns still get a row (spent, no orders yet).
  if (dimension === 'campaign') {
    for (const entry of spend) {
      if (
        range &&
        (entry.period_end < range.from || entry.period_start > range.to)
      ) {
        continue;
      }
      const key = entry.campaign.trim() || UNATTRIBUTED;
      const currency = (entry.currency || 'USD').toUpperCase();
      const mapKey = `${key.toLowerCase()}\u0000${currency}`;
      let row = rows.get(mapKey);
      if (!row) {
        row = {
          key,
          currency,
          orders: 0,
          confirmed: 0,
          delivered: 0,
          cancelled: 0,
          returned: 0,
          cancelledReturned: 0,
          deliveredRevenue: 0,
          confirmationRate: 0,
          returnRate: 0,
          spend: null,
          costPerDelivered: null,
          roas: null,
        };
        rows.set(mapKey, row);
      }
      row.spend = round2((row.spend ?? 0) + (Number(entry.amount) || 0));
    }
  }

  for (const row of rows.values()) {
    row.cancelledReturned = row.cancelled + row.returned;
    row.confirmationRate = row.orders ? row.confirmed / row.orders : 0;
    const deliveredOrReturned = row.delivered + row.returned;
    row.returnRate = deliveredOrReturned
      ? row.returned / deliveredOrReturned
      : 0;
    if (row.spend !== null && row.spend > 0) {
      row.costPerDelivered = row.delivered
        ? round2(row.spend / row.delivered)
        : null;
      row.roas = round2(row.deliveredRevenue / row.spend);
    }
  }

  return [...rows.values()].sort(
    (a, b) =>
      b.deliveredRevenue - a.deliveredRevenue ||
      b.orders - a.orders ||
      a.key.localeCompare(b.key) ||
      a.currency.localeCompare(b.currency)
  );
}

/** Campaign names seen in orders + spend (for pickers/datalists). */
export function campaignList(
  orders: AttributionOrder[],
  spend: AdSpendEntry[]
): string[] {
  const seen = new Map<string, string>();
  for (const order of orders) {
    const campaign = parseAttributionInput(order.attribution)?.utm_campaign;
    if (campaign) seen.set(campaign.toLowerCase(), campaign);
  }
  for (const entry of spend) {
    const campaign = entry.campaign.trim();
    if (campaign) seen.set(campaign.toLowerCase(), campaign);
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

function csvCell(value: string | number | null): string {
  if (value === null) return '';
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** CSV for the current report view (Excel/Bangla BOM added by UI). */
export function buildAttributionCsv(
  rows: AttributionRow[],
  dimension: AttributionDimension
): string {
  const header = [
    dimension,
    'currency',
    'orders',
    'confirmed',
    'delivered',
    'cancelled',
    'returned',
    'delivered_revenue',
    'confirmation_rate_pct',
    'return_rate_pct',
    'ad_spend',
    'cost_per_delivered',
    'roas',
  ];
  const lines = rows.map((row) =>
    [
      row.key,
      row.currency,
      row.orders,
      row.confirmed,
      row.delivered,
      row.cancelled,
      row.returned,
      row.deliveredRevenue.toFixed(2),
      (row.confirmationRate * 100).toFixed(1),
      (row.returnRate * 100).toFixed(1),
      row.spend === null ? null : row.spend.toFixed(2),
      row.costPerDelivered === null ? null : row.costPerDelivered.toFixed(2),
      row.roas === null ? null : row.roas.toFixed(2),
    ]
      .map(csvCell)
      .join(',')
  );
  return [header.join(','), ...lines].join('\n');
}
