// [CUSTOM — Angkon's fork] Chatwoot-gap #5: IMAP "Sync now".
// HONEST STUB: no IMAP library exists in deps, and adding a
// heavy/native one for shared hosting was out of scope, so
// IMAP polling/fetch is NOT implemented. Live inbound is the
// Resend webhook. This endpoint exists so the UI button has a
// truthful answer instead of pretending to sync; it connects
// to nothing and changes nothing.

import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';

export const maxDuration = 30;

export async function POST() {
  try {
    await requireRole('admin');
    return NextResponse.json(
      {
        ok: false,
        error: 'imap_sync_not_implemented',
        detail:
          'IMAP fetch is not implemented yet (no IMAP library in deps). Use the Resend inbound webhook for live email; IMAP settings are stored for a future sync.',
      },
      { status: 501 }
    );
  } catch (err) {
    return toErrorResponse(err);
  }
}
