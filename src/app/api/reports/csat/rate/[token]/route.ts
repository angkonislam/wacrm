// [CUSTOM — Angkon's fork]
// Public CSAT rating API (Chatwoot-gap #4): no login, the
// one-time token in the URL is the credential (stored hashed).
// GET = token state for the /rate page; POST = submit 1-5 +
// optional comment. Rate-limited per IP+token. Cloudflare
// Access note: /rate/* and this API must bypass Access for
// customers to open the link (documented in the README).

import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import { checkRateLimit } from '@/lib/rate-limit';
import { csatTokenState } from '@/features/reports/logic';
import { hashCsatToken, recordCsatRating } from '@/features/reports/csat';

export const maxDuration = 30;

function clientIp(request: Request): string {
  const header = process.env.TRUSTED_CLIENT_IP_HEADER?.trim();
  if (header) {
    const value = request.headers.get(header);
    if (value) return value.split(',')[0].trim();
  }
  return (
    request.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? 'unknown'
  );
}

async function loadRequest(token: string) {
  if (!token || token.length < 20 || token.length > 200) return null;
  const db = supabaseAdmin();
  const { data, error } = await db
    .from('csat_requests')
    .select('id, account_id, status, expires_at, channel')
    .eq('token_hash', hashCsatToken(token))
    .maybeSingle();
  if (error || !data) return null;
  return data as {
    id: string;
    account_id: string;
    status: string;
    expires_at: string;
    channel: string;
  };
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;
  const limit = checkRateLimit(`csat-rate:${clientIp(request)}`, {
    limit: 30,
    windowMs: 10 * 60 * 1000,
  });
  if (!limit.success) {
    return NextResponse.json({ error: 'rate_limited' }, { status: 429 });
  }
  const row = await loadRequest(token);
  const state = csatTokenState(
    row ? { status: row.status, expiresAt: row.expires_at } : null
  );
  return NextResponse.json({ state });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;
  const limit = checkRateLimit(`csat-rate:${clientIp(request)}`, {
    limit: 30,
    windowMs: 10 * 60 * 1000,
  });
  if (!limit.success) {
    return NextResponse.json({ error: 'rate_limited' }, { status: 429 });
  }
  const body = (await request.json().catch(() => ({}))) as {
    rating?: number;
    comment?: string;
  };
  const rating = Number(body.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return NextResponse.json({ error: 'invalid_rating' }, { status: 400 });
  }
  const row = await loadRequest(token);
  if (!row) {
    return NextResponse.json({ state: 'invalid' }, { status: 404 });
  }
  try {
    const result = await recordCsatRating(supabaseAdmin(), row, {
      rating,
      comment: typeof body.comment === 'string' ? body.comment : null,
      source: 'link',
    });
    if (!result.ok) {
      return NextResponse.json(
        { state: result.state },
        { status: result.state === 'pending_migration' ? 503 : 409 }
      );
    }
    return NextResponse.json({ ok: true, state: 'answered' });
  } catch (err) {
    console.error('[csat rate] failed:', err);
    return NextResponse.json({ error: 'internal' }, { status: 500 });
  }
}
