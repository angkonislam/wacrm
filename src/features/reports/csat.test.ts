// [CUSTOM — Angkon's fork] CSAT token/capture tests (fake DB).
import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  createCsatRequest,
  hashCsatToken,
  maybeCaptureKeywordRating,
  recordCsatRating,
} from './csat';

interface Row {
  [key: string]: unknown;
}

/** Minimal chainable fake for the queries csat.ts makes. */
function fakeDb(tables: Record<string, Row[]>, missing = false) {
  const from = (table: string) => {
    const rows = (tables[table] ??= []);
    const filters: [string, unknown][] = [];
    let pendingInsert: Row | null = null;
    let pendingUpdate: Row | null = null;
    const matches = (row: Row) =>
      filters.every(([col, val]) => {
        if (col.startsWith('gt:')) {
          return String(row[col.slice(3)]) > String(val);
        }
        return row[col] === val;
      });
    const builder: Record<string, unknown> = {};
    const chain =
      (fn: (...args: never[]) => void) =>
      (...args: never[]) => {
        fn(...args);
        return builder;
      };
    builder.select = chain(() => {});
    builder.eq = chain((col: string, val: unknown) => filters.push([col, val]));
    builder.gt = chain((col: string, val: unknown) =>
      filters.push([`gt:${col}`, val])
    );
    builder.order = chain(() => {});
    builder.limit = chain(() => {});
    builder.insert = chain((row: Row) => {
      pendingInsert = { id: `id-${rows.length + 1}`, ...row };
      rows.push(pendingInsert);
    });
    builder.update = chain((row: Row) => {
      pendingUpdate = row;
    });
    const settle = () => {
      if (missing) {
        return {
          data: null,
          error: {
            message: 'relation csat_requests does not exist',
            code: '42P01',
          },
        };
      }
      if (pendingInsert) return { data: pendingInsert, error: null };
      if (pendingUpdate) {
        const hit = rows.filter(matches);
        for (const row of hit) Object.assign(row, pendingUpdate);
        return { data: hit, error: null };
      }
      return { data: rows.filter(matches), error: null };
    };
    builder.single = async () => settle();
    builder.maybeSingle = async () => {
      const { data, error } = settle();
      const list = Array.isArray(data) ? data : data ? [data] : [];
      return { data: list[0] ?? null, error };
    };
    builder.then = (resolve: (v: unknown) => void) => resolve(settle());
    return builder;
  };
  return { from } as unknown as SupabaseClient;
}

const future = new Date(Date.now() + 86400000).toISOString();
const past = new Date(Date.now() - 86400000).toISOString();

describe('createCsatRequest', () => {
  it('stores only the token hash, returns the raw token once', async () => {
    const tables: Record<string, Row[]> = {};
    const created = await createCsatRequest(fakeDb(tables), {
      accountId: 'acc',
      channel: 'whatsapp',
      conversationId: 'conv',
      source: 'manual',
    });
    expect(created).not.toBeNull();
    const row = tables['csat_requests'][0];
    expect(row.token_hash).toBe(hashCsatToken(created!.token));
    expect(JSON.stringify(row)).not.toContain(created!.token);
  });

  it('returns null pre-migration instead of throwing', async () => {
    const created = await createCsatRequest(fakeDb({}, true), {
      accountId: 'acc',
      channel: 'website',
      channelConversationId: 'conv',
      source: 'manual',
    });
    expect(created).toBeNull();
  });
});

describe('recordCsatRating one-time + expiry', () => {
  it('second submission is rejected as answered', async () => {
    const tables: Record<string, Row[]> = {
      csat_requests: [
        { id: 'r1', account_id: 'acc', status: 'pending', expires_at: future },
      ],
      csat_ratings: [],
    };
    const db = fakeDb(tables);
    const req = tables.csat_requests[0] as never;
    expect(
      (await recordCsatRating(db, req, { rating: 5, source: 'link' })).ok
    ).toBe(true);
    const second = await recordCsatRating(db, req, {
      rating: 1,
      source: 'link',
    });
    expect(second).toEqual({ ok: false, state: 'answered' });
    expect(tables.csat_ratings).toHaveLength(1);
  });

  it('expired request cannot be answered', async () => {
    const tables: Record<string, Row[]> = {
      csat_requests: [
        { id: 'r1', account_id: 'acc', status: 'pending', expires_at: past },
      ],
    };
    const result = await recordCsatRating(
      fakeDb(tables),
      tables.csat_requests[0] as never,
      { rating: 5, source: 'link' }
    );
    expect(result).toEqual({ ok: false, state: 'expired' });
  });
});

describe('maybeCaptureKeywordRating', () => {
  const setup = () => {
    const tables: Record<string, Row[]> = {
      csat_requests: [
        {
          id: 'r1',
          account_id: 'acc',
          channel: 'whatsapp',
          conversation_id: 'conv',
          status: 'pending',
          expires_at: future,
          created_at: new Date().toISOString(),
        },
      ],
      csat_ratings: [],
    };
    return tables;
  };

  it('captures a lone digit only while a request is pending', async () => {
    const tables = setup();
    const db = fakeDb(tables);
    expect(
      await maybeCaptureKeywordRating(db, {
        accountId: 'acc',
        channel: 'whatsapp',
        conversationId: 'conv',
        text: '5',
      })
    ).toBe(true);
    expect(tables.csat_ratings[0]).toMatchObject({
      rating: 5,
      source: 'keyword',
    });
    // One-time: a second digit is just a normal message now.
    expect(
      await maybeCaptureKeywordRating(db, {
        accountId: 'acc',
        channel: 'whatsapp',
        conversationId: 'conv',
        text: '1',
      })
    ).toBe(false);
  });

  it('ignores non-rating text and never throws pre-migration', async () => {
    const tables = setup();
    expect(
      await maybeCaptureKeywordRating(fakeDb(tables), {
        accountId: 'acc',
        channel: 'whatsapp',
        conversationId: 'conv',
        text: '5 pcs lagbe',
      })
    ).toBe(false);
    expect(
      await maybeCaptureKeywordRating(fakeDb({}, true), {
        accountId: 'acc',
        channel: 'whatsapp',
        conversationId: 'conv',
        text: '5',
      })
    ).toBe(false);
  });
});
