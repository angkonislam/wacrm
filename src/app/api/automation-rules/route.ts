// [CUSTOM — Angkon's fork]
// Automation Rules API (Chatwoot-gap #3): business-hours away
// reply + cross-channel keyword rules. Viewer+ read, owner/admin
// write (rules send messages as the business). Pre-088 (preview
// before merge) returns defaults + pendingMigration instead of
// crashing. Simulate runs client-side in the settings panel with
// the shared logic — it never sends anything.

import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import {
  defaultSettings,
  isMissingAutomationTable,
  parseSettings,
  rowToRule,
  validateRuleInput,
  validateSettingsInput,
} from '@/features/automation-rules/logic';

export const maxDuration = 30;

async function loadAll(accountId: string) {
  const db = supabaseAdmin();
  const [settingsRes, rulesRes] = await Promise.all([
    db
      .from('automation_settings')
      .select('*')
      .eq('account_id', accountId)
      .maybeSingle(),
    db
      .from('automation_keyword_rules')
      .select('*')
      .eq('account_id', accountId)
      .order('created_at', { ascending: true }),
  ]);
  const error = settingsRes.error ?? rulesRes.error;
  if (error) {
    if (isMissingAutomationTable(error)) {
      return {
        pendingMigration: true,
        settings: defaultSettings(),
        rules: [],
      };
    }
    throw error;
  }
  return {
    pendingMigration: false,
    settings: parseSettings(settingsRes.data as Record<string, unknown> | null),
    rules: (rulesRes.data ?? []).map((row) =>
      rowToRule(row as Record<string, unknown>)
    ),
  };
}

export async function GET() {
  try {
    const ctx = await requireRole('viewer');
    return NextResponse.json(await loadAll(ctx.accountId));
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin');
    const body = (await request.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    const db = supabaseAdmin();

    if (body.action === 'save-settings') {
      const validated = validateSettingsInput(body);
      if (!validated.ok) {
        return NextResponse.json({ error: validated.error }, { status: 400 });
      }
      const s = validated.value;
      const { error } = await db.from('automation_settings').upsert(
        {
          account_id: ctx.accountId,
          away_enabled: s.awayEnabled,
          timezone: s.timezone,
          hours: s.hours,
          away_message: s.awayMessage,
          away_cooldown_hours: s.awayCooldownHours,
        },
        { onConflict: 'account_id' }
      );
      if (error) {
        if (isMissingAutomationTable(error)) {
          return NextResponse.json(
            { error: 'pending_migration' },
            { status: 503 }
          );
        }
        throw error;
      }
      return NextResponse.json(await loadAll(ctx.accountId));
    }

    if (body.action === 'save-rule') {
      const validated = validateRuleInput(body);
      if (!validated.ok) {
        return NextResponse.json({ error: validated.error }, { status: 400 });
      }
      const r = validated.value;
      const fields = {
        name: r.name,
        keywords: r.keywords,
        match_type: r.matchType,
        channel_scope: r.channelScope,
        reply_text: r.replyText,
        enabled: r.enabled,
        cooldown_hours: r.cooldownHours,
      };
      const id = typeof body.id === 'string' && body.id ? body.id : null;
      const query = id
        ? db
            .from('automation_keyword_rules')
            .update(fields)
            .eq('id', id)
            .eq('account_id', ctx.accountId)
            .select('id')
        : db
            .from('automation_keyword_rules')
            .insert({
              account_id: ctx.accountId,
              created_by: ctx.userId,
              ...fields,
            })
            .select('id');
      const { data, error } = await query;
      if (error) {
        if (isMissingAutomationTable(error)) {
          return NextResponse.json(
            { error: 'pending_migration' },
            { status: 503 }
          );
        }
        throw error;
      }
      if (!data || data.length === 0) {
        return NextResponse.json({ error: 'not_found' }, { status: 404 });
      }
      return NextResponse.json(await loadAll(ctx.accountId));
    }

    return NextResponse.json({ error: 'unknown_action' }, { status: 400 });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE(request: Request) {
  try {
    const ctx = await requireRole('admin');
    const id = new URL(request.url).searchParams.get('id');
    if (!id) {
      return NextResponse.json({ error: 'missing_fields' }, { status: 400 });
    }
    const { error } = await supabaseAdmin()
      .from('automation_keyword_rules')
      .delete()
      .eq('id', id)
      .eq('account_id', ctx.accountId);
    if (error) {
      if (isMissingAutomationTable(error)) {
        return NextResponse.json(
          { error: 'pending_migration' },
          { status: 503 }
        );
      }
      throw error;
    }
    return NextResponse.json(await loadAll(ctx.accountId));
  } catch (err) {
    return toErrorResponse(err);
  }
}
