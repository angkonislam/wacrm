// [CUSTOM — Angkon's fork]
// CSAT settings API (Chatwoot-gap #4): the auto-send-on-close
// toggle. Default OFF — rating requests are manual unless an
// owner/admin explicitly enables this. GET viewer+, PATCH admin+.

import { NextResponse } from 'next/server';
import {
  getCurrentAccount,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import { isMissingCsatTable } from '@/features/reports/logic';
import { isCsatAutoSendEnabled } from '@/features/reports/csat';

export async function GET() {
  try {
    const ctx = await getCurrentAccount();
    const db = supabaseAdmin();
    const { error } = await db
      .from('csat_settings')
      .select('account_id')
      .eq('account_id', ctx.accountId)
      .maybeSingle();
    return NextResponse.json({
      autoSendOnClose: await isCsatAutoSendEnabled(db, ctx.accountId),
      pendingMigration: Boolean(error && isMissingCsatTable(error)),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PATCH(request: Request) {
  try {
    const ctx = await requireRole('admin');
    const body = (await request.json().catch(() => ({}))) as {
      autoSendOnClose?: boolean;
    };
    if (typeof body.autoSendOnClose !== 'boolean') {
      return NextResponse.json({ error: 'missing_fields' }, { status: 400 });
    }
    const db = supabaseAdmin();
    const { error } = await db.from('csat_settings').upsert(
      {
        account_id: ctx.accountId,
        auto_send_on_close: body.autoSendOnClose,
        updated_by: ctx.userId,
      },
      { onConflict: 'account_id' }
    );
    if (error) {
      if (isMissingCsatTable(error)) {
        return NextResponse.json(
          { error: 'pending_migration' },
          { status: 503 }
        );
      }
      throw error;
    }
    return NextResponse.json({
      ok: true,
      autoSendOnClose: body.autoSendOnClose,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
