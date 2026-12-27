// [CUSTOM — Angkon's fork] Ad Attribution tests.
import { describe, expect, it } from 'vitest';
import {
  aggregateAttribution,
  buildAttributionCsv,
  campaignList,
  isMissingAttribution,
  manualCampaignAttribution,
  mergeFirstTouch,
  parseAttributionFromUrl,
  parseAttributionInput,
  parseWooAttribution,
  type AdSpendEntry,
  type AttributionOrder,
} from './logic';

describe('parseAttributionFromUrl', () => {
  it('captures utm + click ids, landing page and referrer', () => {
    const a = parseAttributionFromUrl(
      'https://miyardokan.com/product/honey?utm_source=facebook&utm_medium=cpc&utm_campaign=ramadan_sale&utm_content=video1&utm_term=honey&fbclid=AbC123',
      'https://www.facebook.com/',
      '2026-12-27T00:00:00.000Z'
    );
    expect(a).toMatchObject({
      utm_source: 'facebook',
      utm_medium: 'cpc',
      utm_campaign: 'ramadan_sale',
      utm_content: 'video1',
      utm_term: 'honey',
      fbclid: 'AbC123',
      referrer: 'https://www.facebook.com/',
      captured_via: 'website',
    });
    expect(a?.landing_page).toContain('/product/honey');
    expect(a?.landing_page).toContain('utm_campaign=ramadan_sale');
  });

  it('returns null for a plain direct visit (no signal)', () => {
    expect(parseAttributionFromUrl('https://miyardokan.com/shop')).toBeNull();
    expect(parseAttributionFromUrl('not a url')).toBeNull();
    expect(parseAttributionFromUrl('javascript:alert(1)')).toBeNull();
  });

  it('strips non-attribution query params (no token/PII smuggling)', () => {
    const a = parseAttributionFromUrl(
      'https://miyardokan.com/checkout?email=a@b.com&token=secret&utm_campaign=x#frag'
    );
    expect(a?.landing_page).not.toContain('email');
    expect(a?.landing_page).not.toContain('secret');
    expect(a?.landing_page).not.toContain('#');
  });

  it('captures gclid / ttclid alone', () => {
    expect(parseAttributionFromUrl('https://x.com/?gclid=G1')?.gclid).toBe(
      'G1'
    );
    expect(parseAttributionFromUrl('https://x.com/?ttclid=T1')?.ttclid).toBe(
      'T1'
    );
  });
});

describe('sanitize / parseAttributionInput', () => {
  it('drops unknown keys, control chars and overlong values', () => {
    const a = parseAttributionInput({
      utm_campaign: '  sale\u0007now  ',
      evil: '<script>',
      utm_source: 'x'.repeat(500),
      landing_page: 'javascript:alert(1)',
    });
    expect(a?.utm_campaign).toBe('sale now');
    expect(a?.utm_source).toHaveLength(200);
    expect(a?.landing_page).toBeUndefined();
    expect(a).not.toHaveProperty('evil');
  });

  it('returns null for empty/garbage input', () => {
    expect(parseAttributionInput(null)).toBeNull();
    expect(parseAttributionInput({})).toBeNull();
    expect(parseAttributionInput({ utm_campaign: '   ' })).toBeNull();
    expect(parseAttributionInput('utm_campaign=x')).toBeNull();
  });
});

describe('mergeFirstTouch (first-touch rule)', () => {
  it('never overwrites an existing first touch', () => {
    const first = { utm_campaign: 'first', utm_source: 'facebook' };
    const later = { utm_campaign: 'second', utm_source: 'google' };
    expect(mergeFirstTouch(first, later)?.utm_campaign).toBe('first');
  });
  it('fills an empty slot', () => {
    expect(mergeFirstTouch(null, { utm_campaign: 'x' })?.utm_campaign).toBe(
      'x'
    );
    expect(mergeFirstTouch({}, { utm_campaign: 'x' })?.utm_campaign).toBe('x');
    expect(mergeFirstTouch(null, null)).toBeNull();
  });
});

describe('parseWooAttribution', () => {
  it('parses WooCommerce Order Attribution core meta', () => {
    const a = parseWooAttribution({
      meta_data: [
        { key: '_wc_order_attribution_source_type', value: 'utm' },
        { key: '_wc_order_attribution_utm_source', value: 'facebook' },
        { key: '_wc_order_attribution_utm_medium', value: 'cpc' },
        { key: '_wc_order_attribution_utm_campaign', value: 'eid_sale' },
        {
          key: '_wc_order_attribution_referrer',
          value: 'https://l.facebook.com/',
        },
        {
          key: '_wc_order_attribution_session_entry',
          value: 'https://miyardokan.com/product/honey?utm_campaign=eid_sale',
        },
      ],
    });
    expect(a).toMatchObject({
      utm_source: 'facebook',
      utm_medium: 'cpc',
      utm_campaign: 'eid_sale',
      captured_via: 'woocommerce',
    });
    expect(a?.landing_page).toContain('/product/honey');
  });

  it('parses _utm_* plugin meta and click ids', () => {
    const a = parseWooAttribution({
      meta_data: [
        { key: '_utm_source', value: 'tiktok' },
        { key: '_utm_campaign', value: 'live_sale' },
        { key: '_ttclid', value: 'TT9' },
      ],
    });
    expect(a).toMatchObject({
      utm_source: 'tiktok',
      utm_campaign: 'live_sale',
      ttclid: 'TT9',
    });
  });

  it('is defensive: organic-only, blobs and junk yield null', () => {
    expect(
      parseWooAttribution({
        meta_data: [
          { key: '_wc_order_attribution_source_type', value: 'organic' },
        ],
      })
    ).toBeNull();
    expect(parseWooAttribution({ meta_data: 'nope' })).toBeNull();
    expect(parseWooAttribution(null)).toBeNull();
    expect(
      parseWooAttribution({
        meta_data: [{ key: '_utm_campaign', value: { nested: true } }],
      })
    ).toBeNull();
  });
});

const order = (partial: Partial<AttributionOrder>): AttributionOrder => ({
  status: 'delivered',
  currency: 'MYR',
  total: 100,
  created_at: '2026-12-20T10:00:00.000Z',
  attribution: {
    utm_campaign: 'ramadan',
    utm_source: 'facebook',
    utm_medium: 'cpc',
  },
  ...partial,
});

describe('aggregateAttribution', () => {
  const orders: AttributionOrder[] = [
    order({ status: 'delivered', total: 100 }),
    order({ status: 'delivered', total: 50 }),
    order({ status: 'confirmed', total: 80 }),
    order({ status: 'cancelled', total: 999 }),
    order({ status: 'returned', total: 999 }),
    order({ status: 'pending', total: 70 }),
    // Same campaign, BDT — must stay a separate row.
    order({ status: 'delivered', total: 2000, currency: 'BDT' }),
    // Unattributed.
    order({ status: 'delivered', total: 30, attribution: null }),
  ];
  const spend: AdSpendEntry[] = [
    {
      campaign: 'Ramadan', // case-insensitive match
      period_start: '2026-12-01',
      period_end: '2026-12-31',
      amount: 60,
      currency: 'MYR',
    },
    {
      campaign: 'ramadan',
      period_start: '2026-12-01',
      period_end: '2026-12-31',
      amount: 1000,
      currency: 'BDT',
    },
    {
      campaign: 'spend_only',
      period_start: '2026-12-01',
      period_end: '2026-12-31',
      amount: 25,
      currency: 'MYR',
    },
  ];

  it('delivered revenue only, per currency, with ROAS + cost/delivered', () => {
    const rows = aggregateAttribution(orders, spend, 'campaign');
    const myr = rows.find((r) => r.key === 'ramadan' && r.currency === 'MYR');
    expect(myr).toMatchObject({
      orders: 6,
      confirmed: 3, // 2 delivered + 1 confirmed
      delivered: 2,
      cancelled: 1,
      returned: 1,
      cancelledReturned: 2,
      deliveredRevenue: 150, // cancelled/returned 999s excluded
      spend: 60,
      costPerDelivered: 30,
      roas: 2.5,
    });
    expect(myr?.confirmationRate).toBeCloseTo(0.5);
    expect(myr?.returnRate).toBeCloseTo(1 / 3);

    const bdt = rows.find((r) => r.key === 'ramadan' && r.currency === 'BDT');
    expect(bdt?.deliveredRevenue).toBe(2000);
    expect(bdt?.roas).toBe(2);

    const unattributed = rows.find((r) => r.key === '(unattributed)');
    expect(unattributed?.deliveredRevenue).toBe(30);
    expect(unattributed?.spend).toBeNull();
    expect(unattributed?.roas).toBeNull();

    // Spend with no orders still shows (money spent, nothing back).
    const spendOnly = rows.find((r) => r.key === 'spend_only');
    expect(spendOnly).toMatchObject({ orders: 0, spend: 25, roas: 0 });
    expect(spendOnly?.costPerDelivered).toBeNull();
  });

  it('source/medium views never attach campaign spend (no double count)', () => {
    const rows = aggregateAttribution(orders, spend, 'source');
    const fb = rows.find((r) => r.key === 'facebook' && r.currency === 'MYR');
    expect(fb?.orders).toBe(6);
    expect(fb?.spend).toBeNull();
    expect(fb?.roas).toBeNull();
  });

  it('date range filters orders and non-overlapping spend', () => {
    const rows = aggregateAttribution(orders, spend, 'campaign', {
      from: '2026-11-01',
      to: '2026-11-30',
    });
    expect(rows).toHaveLength(0); // orders + spend all in December
  });
});

describe('campaignList / CSV / misc', () => {
  it('lists campaigns from orders + spend, deduped', () => {
    expect(
      campaignList(
        [order({}), order({ attribution: { utm_campaign: 'Eid' } })],
        [
          {
            campaign: 'ramadan',
            period_start: '2026-12-01',
            period_end: '2026-12-31',
            amount: 1,
            currency: 'MYR',
          },
        ]
      )
    ).toEqual(['Eid', 'ramadan']);
  });

  it('builds CSV with escaping', () => {
    const rows = aggregateAttribution(
      [order({ attribution: { utm_campaign: 'a,"b"' } })],
      [],
      'campaign'
    );
    const csv = buildAttributionCsv(rows, 'campaign');
    expect(csv.split('\n')[0]).toContain('delivered_revenue');
    expect(csv).toContain('"a,""b"""');
  });

  it('manual campaign + missing-migration detection', () => {
    expect(manualCampaignAttribution(' eid ', 'manual')?.utm_campaign).toBe(
      'eid'
    );
    expect(manualCampaignAttribution('', 'manual')).toBeNull();
    expect(
      isMissingAttribution({
        code: 'PGRST204',
        message: "Could not find the 'attribution' column in the schema cache",
      })
    ).toBe(true);
    expect(isMissingAttribution({ code: '23505', message: 'duplicate' })).toBe(
      false
    );
  });
});
