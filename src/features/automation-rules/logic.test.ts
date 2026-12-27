// [CUSTOM — Angkon's fork] Automation Rules logic tests.
import { describe, expect, it } from 'vitest';
import {
  decideAutomation,
  defaultSettings,
  isCooldownActive,
  isValidTimeZone,
  isWithinBusinessHours,
  isWithinReplyWindow,
  keywordMatches,
  matchKeywordRule,
  parseHours,
  parseKeywords,
  validateRuleInput,
  validateSettingsInput,
  type DayHours,
  type KeywordRule,
} from './logic';

function hours(
  overrides: Partial<Record<number, Partial<DayHours>>> = {}
): DayHours[] {
  return [0, 1, 2, 3, 4, 5, 6].map((day) => ({
    day,
    enabled: true,
    open: '09:00',
    close: '21:00',
    ...overrides[day],
  }));
}

const priceRule: KeywordRule = {
  id: 'r1',
  name: 'Price',
  keywords: ['দাম', 'price'],
  matchType: 'contains',
  channelScope: 'all',
  replyText: 'দাম জানতে product-এর নাম বলুন।',
  enabled: true,
  cooldownHours: 12,
};

describe('business hours + timezone', () => {
  it('Dhaka 10:00 is inside 09:00-21:00, 22:00 is outside', () => {
    // Asia/Dhaka = UTC+6. 2026-12-28 is a Monday.
    expect(
      isWithinBusinessHours(
        hours(),
        'Asia/Dhaka',
        new Date('2026-12-28T04:00:00Z')
      )
    ).toBe(true); // 10:00 Dhaka
    expect(
      isWithinBusinessHours(
        hours(),
        'Asia/Dhaka',
        new Date('2026-12-28T16:00:00Z')
      )
    ).toBe(false); // 22:00 Dhaka
  });

  it('same instant differs by timezone (KL is UTC+8)', () => {
    const instant = new Date('2026-12-28T13:30:00Z'); // Dhaka 19:30, KL 21:30
    expect(isWithinBusinessHours(hours(), 'Asia/Dhaka', instant)).toBe(true);
    expect(isWithinBusinessHours(hours(), 'Asia/Kuala_Lumpur', instant)).toBe(
      false
    );
  });

  it('open boundary inclusive, close boundary exclusive', () => {
    expect(
      isWithinBusinessHours(
        hours(),
        'Asia/Dhaka',
        new Date('2026-12-28T03:00:00Z')
      )
    ).toBe(true); // exactly 09:00
    expect(
      isWithinBusinessHours(
        hours(),
        'Asia/Dhaka',
        new Date('2026-12-28T15:00:00Z')
      )
    ).toBe(false); // exactly 21:00
  });

  it('disabled day is closed', () => {
    const h = hours({ 5: { enabled: false } }); // Friday off
    // 2027-01-01 is a Friday; 10:00 Dhaka.
    expect(
      isWithinBusinessHours(h, 'Asia/Dhaka', new Date('2027-01-01T04:00:00Z'))
    ).toBe(false);
  });

  it('overnight span: Fri 20:00-02:00 covers Fri night and Sat 01:00', () => {
    const h = hours({
      5: { open: '20:00', close: '02:00' },
      6: { enabled: false },
    });
    // Fri 2027-01-01 21:00 Dhaka = 15:00Z
    expect(
      isWithinBusinessHours(h, 'Asia/Dhaka', new Date('2027-01-01T15:00:00Z'))
    ).toBe(true);
    // Sat 2027-01-02 01:00 Dhaka = Fri 19:00Z (spill, Sat disabled)
    expect(
      isWithinBusinessHours(h, 'Asia/Dhaka', new Date('2027-01-01T19:00:00Z'))
    ).toBe(true);
    // Sat 03:00 Dhaka = Fri 21:00Z — after close
    expect(
      isWithinBusinessHours(h, 'Asia/Dhaka', new Date('2027-01-01T21:00:00Z'))
    ).toBe(false);
    // Fri 19:00 Dhaka = 13:00Z — before open
    expect(
      isWithinBusinessHours(h, 'Asia/Dhaka', new Date('2027-01-01T13:00:00Z'))
    ).toBe(false);
  });

  it('open === close means open 24 hours', () => {
    const h = hours({ 1: { open: '00:00', close: '00:00' } });
    expect(
      isWithinBusinessHours(h, 'Asia/Dhaka', new Date('2026-12-27T20:00:00Z'))
    ).toBe(true); // Mon 02:00 Dhaka
  });

  it('invalid timezone falls back instead of throwing', () => {
    expect(isValidTimeZone('Asia/Dhaka')).toBe(true);
    expect(isValidTimeZone('Not/AZone')).toBe(false);
    expect(() =>
      isWithinBusinessHours(hours(), 'Not/AZone', new Date())
    ).not.toThrow();
  });

  it('parseHours always returns 7 sane entries', () => {
    expect(parseHours(null)).toHaveLength(7);
    expect(
      parseHours([{ day: 1, enabled: false, open: 'bad', close: '25:00' }])[1]
    ).toEqual({
      day: 1,
      enabled: false,
      open: '09:00',
      close: '21:00',
    });
  });
});

describe('keyword matching', () => {
  it('contains matches Bangla + English, case/punctuation tolerant', () => {
    expect(keywordMatches('ভাই দাম কত?', 'দাম', 'contains')).toBe(true);
    expect(keywordMatches('Price please', 'price', 'contains')).toBe(true);
    expect(keywordMatches('hello', 'price', 'contains')).toBe(false);
  });

  it('exact requires the whole message', () => {
    expect(keywordMatches('Price!', 'price', 'exact')).toBe(true);
    expect(keywordMatches('price please', 'price', 'exact')).toBe(false);
    expect(keywordMatches('দাম।', 'দাম', 'exact')).toBe(true);
  });

  it('scope all vs specific channel, disabled rules skipped', () => {
    const waOnly = {
      ...priceRule,
      id: 'r2',
      channelScope: 'whatsapp' as const,
    };
    expect(matchKeywordRule([waOnly], 'price', 'facebook')).toBeNull();
    expect(matchKeywordRule([waOnly], 'price', 'whatsapp')?.rule.id).toBe('r2');
    expect(matchKeywordRule([priceRule], 'দাম কত', 'tiktok')?.keyword).toBe(
      'দাম'
    );
    expect(
      matchKeywordRule([{ ...priceRule, enabled: false }], 'price', 'website')
    ).toBeNull();
  });

  it('first matching rule wins', () => {
    const second = { ...priceRule, id: 'r9', replyText: 'other' };
    expect(
      matchKeywordRule([priceRule, second], 'price', 'website')?.rule.id
    ).toBe('r1');
  });
});

describe('reply windows + cooldown', () => {
  const now = new Date('2026-12-28T12:00:00Z');
  it('WhatsApp/FB/IG 24h, TikTok 48h, Website unlimited', () => {
    const h25 = new Date(now.getTime() - 25 * 3600_000);
    const h47 = new Date(now.getTime() - 47 * 3600_000);
    expect(isWithinReplyWindow('whatsapp', h25, now)).toBe(false);
    expect(isWithinReplyWindow('facebook', h47, now)).toBe(false);
    expect(isWithinReplyWindow('instagram', now, now)).toBe(true);
    expect(isWithinReplyWindow('tiktok', h47, now)).toBe(true);
    expect(isWithinReplyWindow('tiktok', h25, now)).toBe(true);
    expect(isWithinReplyWindow('website', null, now)).toBe(true);
    expect(isWithinReplyWindow('whatsapp', null, now)).toBe(false);
  });

  it('cooldown active inside the window, free after, 0 = never', () => {
    const sent = new Date(now.getTime() - 11 * 3600_000);
    expect(isCooldownActive(sent, 12, now)).toBe(true);
    expect(
      isCooldownActive(new Date(now.getTime() - 12 * 3600_000), 12, now)
    ).toBe(false);
    expect(isCooldownActive(sent, 0, now)).toBe(false);
    expect(isCooldownActive(null, 12, now)).toBe(false);
  });
});

describe('decideAutomation precedence + gates', () => {
  const settings = {
    ...defaultSettings(),
    awayEnabled: true,
    timezone: 'Asia/Dhaka',
  };
  const inside = new Date('2026-12-28T04:00:00Z'); // Mon 10:00 Dhaka
  const outside = new Date('2026-12-28T16:00:00Z'); // Mon 22:00 Dhaka

  it('keyword beats away outside hours; keyword also fires inside', () => {
    const d = decideAutomation({
      settings,
      rules: [priceRule],
      channel: 'whatsapp',
      text: 'দাম কত',
      now: outside,
    });
    expect(d.action).toBe('keyword');
    const d2 = decideAutomation({
      settings,
      rules: [priceRule],
      channel: 'facebook',
      text: 'price?',
      now: inside,
    });
    expect(d2.action).toBe('keyword');
  });

  it('away only outside hours and only when enabled', () => {
    expect(
      decideAutomation({
        settings,
        rules: [],
        channel: 'website',
        text: 'hi',
        now: outside,
      }).action
    ).toBe('away');
    expect(
      decideAutomation({
        settings,
        rules: [],
        channel: 'website',
        text: 'hi',
        now: inside,
      })
    ).toMatchObject({ action: 'none', reason: 'inside_hours' });
    expect(
      decideAutomation({
        settings: { ...settings, awayEnabled: false },
        rules: [],
        channel: 'website',
        text: 'hi',
        now: outside,
      })
    ).toMatchObject({ action: 'none', reason: 'away_disabled' });
  });

  it('echo, opt-out, STOP keyword and stale window all block', () => {
    const base = {
      settings,
      rules: [priceRule],
      channel: 'whatsapp' as const,
      text: 'price',
      now: outside,
    };
    expect(decideAutomation({ ...base, isEcho: true })).toMatchObject({
      reason: 'echo',
    });
    expect(decideAutomation({ ...base, optedOut: true })).toMatchObject({
      reason: 'opted_out',
    });
    expect(decideAutomation({ ...base, text: 'STOP' })).toMatchObject({
      reason: 'opt_keyword',
    });
    expect(decideAutomation({ ...base, text: 'বন্ধ' })).toMatchObject({
      reason: 'opt_keyword',
    });
    expect(
      decideAutomation({
        ...base,
        lastCustomerMessageAt: new Date(outside.getTime() - 30 * 3600_000),
      })
    ).toMatchObject({ reason: 'outside_window' });
  });
});

describe('validation', () => {
  it('settings: bad timezone / bad hours / empty away message rejected', () => {
    expect(validateSettingsInput({ timezone: 'Nope' }).ok).toBe(false);
    expect(
      validateSettingsInput({
        timezone: 'Asia/Dhaka',
        hours: [{ day: 1, enabled: true, open: '9am', close: '21:00' }],
      }).ok
    ).toBe(false);
    expect(
      validateSettingsInput({
        timezone: 'Asia/Dhaka',
        awayEnabled: true,
        awayMessage: ' ',
      }).ok
    ).toBe(false);
    const ok = validateSettingsInput({
      timezone: 'Asia/Dhaka',
      awayEnabled: true,
      awayMessage: 'বন্ধ',
      awayCooldownHours: 999,
    });
    expect(ok.ok && ok.value.awayCooldownHours).toBe(168);
  });

  it('rule: keywords parsed/deduped, reply required, scope sanitized', () => {
    expect(parseKeywords('দাম, price, দাম\nCOD')).toEqual([
      'দাম',
      'price',
      'COD',
    ]);
    expect(validateRuleInput({ keywords: '', replyText: 'x' }).ok).toBe(false);
    expect(validateRuleInput({ keywords: 'price', replyText: '' }).ok).toBe(
      false
    );
    const ok = validateRuleInput({
      keywords: 'price',
      replyText: 'hi',
      channelScope: 'bogus',
      matchType: 'exact',
    });
    expect(ok.ok && ok.value.channelScope).toBe('all');
    expect(ok.ok && ok.value.name).toBe('price');
  });
});
