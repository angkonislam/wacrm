// [CUSTOM — Angkon's fork] Automation Rules engine tests (fake DB).
import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { runAutomationRules } from './engine';

interface StateRow {
  account_id: string;
  channel: string;
  conversation_key: string;
  rule_key: string;
  last_sent_at: string;
}

function fakeDb(opts: {
  settings?: Record<string, unknown> | null;
  rules?: Record<string, unknown>[];
  state?: StateRow[];
  contactOptIn?: string;
  missingTables?: boolean;
}) {
  const state: StateRow[] = [...(opts.state ?? [])];
  const missing = {
    data: null,
    error: {
      message: 'relation automation_settings does not exist',
      code: '42P01',
    },
  };

  function builder(table: string) {
    const filters: Record<string, unknown> = {};
    let ltFilter: { col: string; value: string } | null = null;
    let updatePatch: Record<string, unknown> | null = null;
    const api: Record<string, unknown> = {};
    const match = (row: Record<string, unknown>) =>
      Object.entries(filters).every(([k, v]) => row[k] === v) &&
      (!ltFilter || String(row[ltFilter.col]) < ltFilter.value);

    api.select = () => api;
    api.eq = (col: string, value: unknown) => {
      filters[col] = value;
      return api;
    };
    api.lt = (col: string, value: string) => {
      ltFilter = { col, value };
      return api;
    };
    api.order = async () =>
      opts.missingTables ? missing : { data: opts.rules ?? [], error: null };
    api.maybeSingle = async () => {
      if (opts.missingTables) return missing;
      if (table === 'automation_settings') {
        return { data: opts.settings ?? null, error: null };
      }
      if (table === 'contacts') {
        return {
          data: { marketing_opt_in: opts.contactOptIn ?? 'unknown' },
          error: null,
        };
      }
      if (table === 'channel_conversations') {
        return { data: { contact_id: 'contact-1' }, error: null };
      }
      return { data: null, error: null };
    };
    api.insert = async (row: StateRow) => {
      const dup = state.some(
        (r) =>
          r.account_id === row.account_id &&
          r.channel === row.channel &&
          r.conversation_key === row.conversation_key &&
          r.rule_key === row.rule_key
      );
      if (dup) return { error: { code: '23505', message: 'duplicate' } };
      state.push({ ...row });
      return { error: null };
    };
    api.update = (patch: Record<string, unknown>) => {
      updatePatch = patch;
      return api;
    };
    // update(...).eq(...)...lt(...).select(...) and bare update chains
    const applyUpdate = () => {
      const rows = state.filter((r) =>
        match(r as unknown as Record<string, unknown>)
      );
      for (const row of rows) Object.assign(row, updatePatch);
      return rows;
    };
    api.then = (resolve: (v: unknown) => void) => {
      if (updatePatch) {
        const rows = applyUpdate();
        resolve({ data: rows, error: null });
      } else {
        resolve({ data: [], error: null });
      }
    };
    return api;
  }

  return {
    db: { from: builder } as unknown as SupabaseClient,
    state,
  };
}

const awaySettings = {
  away_enabled: true,
  timezone: 'Asia/Dhaka',
  hours: [0, 1, 2, 3, 4, 5, 6].map((day) => ({
    day,
    enabled: true,
    open: '09:00',
    close: '21:00',
  })),
  away_message: 'বন্ধ আছি',
  away_cooldown_hours: 12,
};
const outside = new Date('2026-12-28T16:00:00Z'); // Mon 22:00 Dhaka

function input(send: (t: string, k: 'away' | 'keyword') => Promise<boolean>) {
  return {
    accountId: 'acc-1',
    channel: 'website' as const,
    conversationKey: 'conv-1',
    text: 'hello',
    now: outside,
    send,
  };
}

describe('runAutomationRules', () => {
  it('sends away reply outside hours and claims cooldown', async () => {
    const { db, state } = fakeDb({ settings: awaySettings });
    const send = vi.fn(async () => true);
    const res = await runAutomationRules(db, input(send));
    expect(res).toEqual({ sent: true, kind: 'away', reason: 'outside_hours' });
    expect(send).toHaveBeenCalledWith('বন্ধ আছি', 'away');
    expect(state).toHaveLength(1);
  });

  it('second message inside cooldown does not resend', async () => {
    const { db } = fakeDb({
      settings: awaySettings,
      state: [
        {
          account_id: 'acc-1',
          channel: 'website',
          conversation_key: 'conv-1',
          rule_key: 'away',
          last_sent_at: new Date(outside.getTime() - 3600_000).toISOString(),
        },
      ],
    });
    const send = vi.fn(async () => true);
    const res = await runAutomationRules(db, input(send));
    expect(res).toMatchObject({ sent: false, reason: 'cooldown' });
    expect(send).not.toHaveBeenCalled();
  });

  it('after cooldown expires it sends again (conditional update claim)', async () => {
    const { db, state } = fakeDb({
      settings: awaySettings,
      state: [
        {
          account_id: 'acc-1',
          channel: 'website',
          conversation_key: 'conv-1',
          rule_key: 'away',
          last_sent_at: new Date(
            outside.getTime() - 13 * 3600_000
          ).toISOString(),
        },
      ],
    });
    const res = await runAutomationRules(
      db,
      input(async () => true)
    );
    expect(res.sent).toBe(true);
    expect(state[0].last_sent_at).toBe(outside.toISOString());
  });

  it('failed send releases the claim for a retry', async () => {
    const { db, state } = fakeDb({ settings: awaySettings });
    const res = await runAutomationRules(
      db,
      input(async () => false)
    );
    expect(res).toMatchObject({ sent: false, reason: 'send_failed' });
    expect(state[0].last_sent_at).toBe(new Date(0).toISOString());
    const retry = await runAutomationRules(
      db,
      input(async () => true)
    );
    expect(retry.sent).toBe(true);
  });

  it('opted-out contact gets nothing; echo gets nothing', async () => {
    const { db } = fakeDb({
      settings: awaySettings,
      contactOptIn: 'opted_out',
    });
    const send = vi.fn(async () => true);
    expect(await runAutomationRules(db, input(send))).toMatchObject({
      sent: false,
      reason: 'opted_out',
    });
    expect(
      await runAutomationRules(db, { ...input(send), isEcho: true })
    ).toMatchObject({ sent: false, reason: 'echo' });
    expect(send).not.toHaveBeenCalled();
  });

  it('keyword rule fires with its own cooldown key', async () => {
    const { db, state } = fakeDb({
      settings: { ...awaySettings, away_enabled: false },
      rules: [
        {
          id: 'rule-1',
          name: 'Price',
          keywords: ['দাম'],
          match_type: 'contains',
          channel_scope: 'all',
          reply_text: 'দাম জানতে নাম বলুন',
          enabled: true,
          cooldown_hours: 12,
        },
      ],
    });
    const send = vi.fn(async () => true);
    const res = await runAutomationRules(db, {
      ...input(send),
      text: 'দাম কত?',
    });
    expect(res).toMatchObject({ sent: true, kind: 'keyword' });
    expect(state[0].rule_key).toBe('rule-1');
  });

  it('pre-migration (088 pending) is a graceful no-op, never throws', async () => {
    const { db } = fakeDb({ missingTables: true });
    const res = await runAutomationRules(
      db,
      input(async () => true)
    );
    expect(res).toMatchObject({ sent: false, reason: 'pending_migration' });
  });

  it('send throwing is caught (webhook ack safe)', async () => {
    const { db } = fakeDb({ settings: awaySettings });
    const res = await runAutomationRules(
      db,
      input(async () => {
        throw new Error('network down');
      })
    );
    expect(res).toMatchObject({ sent: false, reason: 'send_failed' });
  });
});
