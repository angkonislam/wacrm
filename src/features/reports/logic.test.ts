// [CUSTOM — Angkon's fork] Reports + CSAT logic tests.
import { describe, expect, it } from 'vitest';
import {
  broadcastSummary,
  channelStats,
  csatSummary,
  csatTokenState,
  firstResponseEpisodes,
  median,
  parseKeywordRating,
  resolveRange,
  salesByCurrency,
  staffStats,
  type ReportMessage,
} from './logic';

const range = {
  from: '2026-12-20T00:00:00.000Z',
  to: '2026-12-27T00:00:00.000Z',
};

const msg = (
  partial: Partial<ReportMessage> & { createdAt: string }
): ReportMessage => ({
  conversationId: 'c1',
  channel: 'whatsapp',
  senderType: 'customer',
  senderId: null,
  status: 'sent',
  ...partial,
});

describe('resolveRange', () => {
  it('uses explicit from/to when valid', () => {
    expect(
      resolveRange('custom', '2026-12-01T00:00:00Z', '2026-12-08T00:00:00Z')
    ).toEqual({
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-08T00:00:00.000Z',
    });
  });
  it('falls back to 30d for invalid custom input', () => {
    const now = new Date('2026-12-27T12:00:00Z');
    const r = resolveRange('custom', 'junk', 'junk', now);
    expect(Date.parse(r.to) - Date.parse(r.from)).toBe(30 * 24 * 3600 * 1000);
  });
  it('7d preset is a rolling week', () => {
    const now = new Date('2026-12-27T12:00:00Z');
    const r = resolveRange('7d', null, null, now);
    expect(r.from).toBe('2026-12-20T12:00:00.000Z');
  });
});

describe('median', () => {
  it('handles odd/even/empty', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});

describe('firstResponseEpisodes', () => {
  it('pairs a customer turn start with the next human reply, skipping bot + failed', () => {
    const episodes = firstResponseEpisodes(
      [
        msg({ createdAt: '2026-12-21T10:00:00Z' }),
        msg({ createdAt: '2026-12-21T10:01:00Z' }), // same turn
        msg({
          createdAt: '2026-12-21T10:02:00Z',
          senderType: 'bot',
        }),
        msg({
          createdAt: '2026-12-21T10:03:00Z',
          senderType: 'agent',
          senderId: 'staff-a',
          status: 'failed',
        }),
        msg({
          createdAt: '2026-12-21T10:30:00Z',
          senderType: 'agent',
          senderId: 'staff-a',
        }),
      ],
      range
    );
    expect(episodes).toHaveLength(1);
    expect(episodes[0].minutes).toBe(30);
    expect(episodes[0].senderId).toBe('staff-a');
  });

  it('counts a new turn after an agent reply as a new episode', () => {
    const episodes = firstResponseEpisodes(
      [
        msg({ createdAt: '2026-12-21T10:00:00Z' }),
        msg({
          createdAt: '2026-12-21T10:10:00Z',
          senderType: 'agent',
          senderId: 'a',
        }),
        msg({ createdAt: '2026-12-21T11:00:00Z' }),
        msg({
          createdAt: '2026-12-21T11:05:00Z',
          senderType: 'agent',
          senderId: 'b',
        }),
      ],
      range
    );
    expect(episodes.map((e) => e.minutes)).toEqual([10, 5]);
  });

  it('excludes turns starting before the range but uses pre-range context', () => {
    const episodes = firstResponseEpisodes(
      [
        // Customer turn started before range, agent reply inside:
        // not an episode for this range.
        msg({ conversationId: 'old', createdAt: '2026-12-19T23:00:00Z' }),
        msg({
          conversationId: 'old',
          createdAt: '2026-12-20T01:00:00Z',
          senderType: 'agent',
          senderId: 'a',
        }),
        // Follow-up customer message inside range is the SAME
        // turn (previous message was customer) — no new episode.
        msg({ conversationId: 'old2', createdAt: '2026-12-19T23:00:00Z' }),
        msg({ conversationId: 'old2', createdAt: '2026-12-20T01:00:00Z' }),
        msg({
          conversationId: 'old2',
          createdAt: '2026-12-20T02:00:00Z',
          senderType: 'agent',
          senderId: 'a',
        }),
      ],
      range
    );
    expect(episodes).toHaveLength(0);
  });

  it('unanswered turns produce no episode', () => {
    expect(
      firstResponseEpisodes([msg({ createdAt: '2026-12-21T10:00:00Z' })], range)
    ).toHaveLength(0);
  });
});

describe('staffStats', () => {
  it('counts replies per staff, buckets unknown, includes zero-reply staff', () => {
    const messages = [
      msg({ createdAt: '2026-12-21T10:00:00Z' }),
      msg({
        createdAt: '2026-12-21T10:10:00Z',
        senderType: 'agent',
        senderId: 'a',
      }),
      msg({
        createdAt: '2026-12-21T10:20:00Z',
        senderType: 'agent',
        senderId: 'a',
      }),
      msg({
        createdAt: '2026-12-21T10:30:00Z',
        senderType: 'agent',
        senderId: null,
        channel: 'facebook',
        conversationId: 'c2',
      }),
      // Outside range: not counted.
      msg({
        createdAt: '2026-12-19T10:00:00Z',
        senderType: 'agent',
        senderId: 'a',
      }),
    ];
    const episodes = firstResponseEpisodes(messages, range);
    const stats = staffStats(messages, episodes, range, ['a', 'idle']);
    const byId = Object.fromEntries(stats.map((s) => [s.userId, s]));
    expect(byId['a'].replies).toBe(2);
    expect(byId['a'].firstResponse.medianMinutes).toBe(10);
    expect(byId['unknown'].replies).toBe(1);
    expect(byId['idle'].replies).toBe(0);
    expect(byId['idle'].firstResponse.count).toBe(0);
  });
});

describe('channelStats', () => {
  it('aggregates volume, resolutions and status snapshot per channel', () => {
    const stats = channelStats(
      [
        {
          channel: 'whatsapp',
          status: 'closed',
          createdAt: '2026-12-21T00:00:00Z',
          closedAt: '2026-12-22T00:00:00Z',
        },
        {
          channel: 'whatsapp',
          status: 'open',
          createdAt: '2026-12-01T00:00:00Z',
          closedAt: null,
        },
        {
          channel: 'website',
          status: 'pending',
          createdAt: '2026-12-21T00:00:00Z',
          closedAt: null,
        },
      ],
      [
        msg({ createdAt: '2026-12-21T10:00:00Z' }),
        msg({
          createdAt: '2026-12-21T10:05:00Z',
          senderType: 'agent',
          senderId: 'a',
        }),
      ],
      range
    );
    const wa = stats.find((s) => s.channel === 'whatsapp')!;
    expect(wa.conversationsStarted).toBe(1);
    expect(wa.inbound).toBe(1);
    expect(wa.outbound).toBe(1);
    expect(wa.resolvedInRange).toBe(1);
    expect(wa.statusCounts).toEqual({ open: 1, pending: 0, closed: 1 });
    expect(stats.find((s) => s.channel === 'tiktok')!.inbound).toBe(0);
  });
});

describe('salesByCurrency', () => {
  it('never mixes MYR and BDT; cancelled excluded from sales; refunds net off', () => {
    const rows = salesByCurrency(
      [
        {
          currency: 'MYR',
          status: 'delivered',
          total: 100,
          createdAt: '2026-12-21T00:00:00Z',
        },
        {
          currency: 'MYR',
          status: 'cancelled',
          total: 50,
          createdAt: '2026-12-21T00:00:00Z',
        },
        {
          currency: 'BDT',
          status: 'confirmed',
          total: 2000,
          createdAt: '2026-12-21T00:00:00Z',
        },
        {
          currency: 'MYR',
          status: 'delivered',
          total: 999,
          createdAt: '2026-12-01T00:00:00Z',
        },
      ],
      [
        {
          currency: 'MYR',
          kind: 'payment',
          amount: 100,
          paidAt: '2026-12-22T00:00:00Z',
        },
        {
          currency: 'MYR',
          kind: 'refund',
          amount: 20,
          paidAt: '2026-12-23T00:00:00Z',
        },
        {
          currency: 'BDT',
          kind: 'payment',
          amount: 500,
          paidAt: '2026-12-22T00:00:00Z',
        },
      ],
      range
    );
    expect(rows.map((r) => r.currency)).toEqual(['MYR', 'BDT']);
    expect(rows[0]).toMatchObject({
      orders: 2,
      salesTotal: 100,
      delivered: 1,
      cancelledOrReturned: 1,
      collectedNet: 80,
    });
    expect(rows[1]).toMatchObject({
      orders: 1,
      salesTotal: 2000,
      collectedNet: 500,
    });
  });
});

describe('broadcastSummary', () => {
  it('sums counts in range and computes rates', () => {
    const s = broadcastSummary(
      [
        {
          status: 'sent',
          totalRecipients: 100,
          sentCount: 100,
          deliveredCount: 90,
          readCount: 45,
          repliedCount: 9,
          failedCount: 10,
          createdAt: '2026-12-21T00:00:00Z',
        },
        {
          status: 'sent',
          totalRecipients: 5,
          sentCount: 5,
          deliveredCount: 5,
          readCount: 5,
          repliedCount: 5,
          failedCount: 0,
          createdAt: '2026-12-01T00:00:00Z',
        },
      ],
      range
    );
    expect(s.broadcasts).toBe(1);
    expect(s.deliveryRate).toBeCloseTo(0.9);
    expect(s.readRate).toBeCloseTo(0.5);
    expect(s.replyRate).toBeCloseTo(0.1);
  });
  it('rates are null with no sends', () => {
    expect(broadcastSummary([], range).deliveryRate).toBeNull();
  });
});

describe('csatSummary', () => {
  it('average, distribution, response rate, recent first', () => {
    const s = csatSummary(
      [
        {
          rating: 5,
          comment: 'great',
          channel: 'whatsapp',
          source: 'link',
          createdAt: '2026-12-21T00:00:00Z',
        },
        {
          rating: 5,
          comment: null,
          channel: 'website',
          source: 'keyword',
          createdAt: '2026-12-22T00:00:00Z',
        },
        {
          rating: 2,
          comment: 'slow',
          channel: 'whatsapp',
          source: 'link',
          createdAt: '2026-12-23T00:00:00Z',
        },
        {
          rating: 1,
          comment: null,
          channel: 'whatsapp',
          source: 'link',
          createdAt: '2026-12-01T00:00:00Z',
        },
      ],
      6,
      range
    );
    expect(s.responses).toBe(3);
    expect(s.average).toBeCloseTo(4);
    expect(s.distribution).toEqual([0, 1, 0, 0, 2]);
    expect(s.responseRate).toBeCloseTo(0.5);
    expect(s.recent[0].comment).toBe('slow');
  });
});

describe('parseKeywordRating', () => {
  it('accepts a lone 1-5 (and 5/5), rejects everything else', () => {
    expect(parseKeywordRating('5')).toBe(5);
    expect(parseKeywordRating(' 3 ')).toBe(3);
    expect(parseKeywordRating('4/5')).toBe(4);
    expect(parseKeywordRating('0')).toBeNull();
    expect(parseKeywordRating('6')).toBeNull();
    expect(parseKeywordRating('5 pcs')).toBeNull();
    expect(parseKeywordRating('দাম ৫')).toBeNull();
    expect(parseKeywordRating('')).toBeNull();
    expect(parseKeywordRating(null)).toBeNull();
  });
});

describe('csatTokenState (one-time + expiry)', () => {
  const now = new Date('2026-12-27T00:00:00Z');
  it('pending before expiry', () => {
    expect(
      csatTokenState(
        { status: 'pending', expiresAt: '2027-01-03T00:00:00Z' },
        now
      )
    ).toBe('pending');
  });
  it('answered is final even before expiry (one-time)', () => {
    expect(
      csatTokenState(
        { status: 'answered', expiresAt: '2027-01-03T00:00:00Z' },
        now
      )
    ).toBe('answered');
  });
  it('expired after expires_at', () => {
    expect(
      csatTokenState(
        { status: 'pending', expiresAt: '2026-12-26T00:00:00Z' },
        now
      )
    ).toBe('expired');
  });
  it('unknown token is invalid', () => {
    expect(csatTokenState(null, now)).toBe('invalid');
  });
});
