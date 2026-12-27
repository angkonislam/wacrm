// [CUSTOM — Angkon's fork] Chatwoot-gap #5: Email settings API.
// Owner/admin only. Mailbox passwords + Resend secrets are
// stored encrypted (migration 090, ENCRYPTION_KEY helper) and
// never returned — has* booleans + fixed masks are all the UI
// learns. Blank secret field on save = keep the saved secret;
// explicit clear* flags remove one.

import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import { encrypt } from '@/lib/whatsapp/encryption';
import {
  isMissingEmailTable,
  parseMailboxConfig,
  type MailboxConfigInput,
} from '@/features/email-inbox/logic';
import {
  loadEmailSettings,
  presentEmailSettings,
} from '@/features/email-inbox/sync';

export const maxDuration = 30;

interface SaveBody extends MailboxConfigInput {
  action?: string;
  enabled?: boolean;
  imapPassword?: string;
  smtpPassword?: string;
  resendSigningSecret?: string;
  resendApiKey?: string;
  clearImapPassword?: boolean;
  clearSmtpPassword?: boolean;
  clearResendSigningSecret?: boolean;
  clearResendApiKey?: boolean;
  clearField?: string;
}

export async function GET(request: Request) {
  try {
    const ctx = await requireRole('admin');
    const { row, error } = await loadEmailSettings(
      supabaseAdmin(),
      ctx.accountId
    );
    if (error) {
      if (isMissingEmailTable(error)) {
        return NextResponse.json(
          presentEmailSettings(request, ctx.accountId, null, true)
        );
      }
      throw error;
    }
    return NextResponse.json(presentEmailSettings(request, ctx.accountId, row));
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin');
    const body = (await request.json().catch(() => ({}))) as SaveBody;
    const db = supabaseAdmin();
    const { row: existing, error: loadError } = await loadEmailSettings(
      db,
      ctx.accountId
    );
    if (loadError) {
      if (isMissingEmailTable(loadError)) {
        return NextResponse.json(
          { error: 'pending_migration' },
          { status: 503 }
        );
      }
      throw loadError;
    }

    const patch: Record<string, unknown> = {
      account_id: ctx.accountId,
      created_by: existing?.created_by ?? ctx.userId,
    };

    if (body.action === 'save') {
      const cfg = parseMailboxConfig(body);
      // Reject (don't silently null) a typed-but-invalid value so
      // the admin notices a typo instead of a broken mailbox.
      const invalid =
        (body.fromAddress?.trim() && !cfg.fromAddress) ||
        (body.imapHost?.trim() && !cfg.imapHost) ||
        (body.smtpHost?.trim() && !cfg.smtpHost);
      if (invalid) {
        return NextResponse.json({ error: 'invalid_fields' }, { status: 400 });
      }
      patch.from_address = cfg.fromAddress;
      patch.from_name = cfg.fromName;
      patch.imap_host = cfg.imapHost;
      patch.imap_port = cfg.imapPort;
      patch.imap_user = cfg.imapUser;
      patch.imap_secure = cfg.imapSecure;
      patch.smtp_host = cfg.smtpHost;
      patch.smtp_port = cfg.smtpPort;
      patch.smtp_user = cfg.smtpUser;
      patch.smtp_secure = cfg.smtpSecure;

      const secret = (
        value: string | undefined,
        clear: boolean | undefined,
        column: string
      ) => {
        if (clear) patch[column] = null;
        else if (value?.trim()) patch[column] = encrypt(value.trim());
        // blank = keep existing secret untouched
      };
      secret(
        body.imapPassword,
        body.clearImapPassword,
        'imap_password_encrypted'
      );
      secret(
        body.smtpPassword,
        body.clearSmtpPassword,
        'smtp_password_encrypted'
      );
      secret(
        body.resendSigningSecret,
        body.clearResendSigningSecret,
        'resend_signing_secret_encrypted'
      );
      secret(
        body.resendApiKey,
        body.clearResendApiKey,
        'resend_api_key_encrypted'
      );
    } else if (body.action === 'clear-secret') {
      const columns: Record<string, string> = {
        clearImapPassword: 'imap_password_encrypted',
        clearSmtpPassword: 'smtp_password_encrypted',
        clearResendSigningSecret: 'resend_signing_secret_encrypted',
        clearResendApiKey: 'resend_api_key_encrypted',
      };
      const column = body.clearField ? columns[body.clearField] : undefined;
      if (!column) {
        return NextResponse.json({ error: 'unknown_action' }, { status: 400 });
      }
      patch[column] = null;
    } else if (body.action === 'set-enabled') {
      patch.enabled = Boolean(body.enabled);
    } else if (body.action === 'disconnect') {
      // Remove every secret + disable; config text stays so the
      // admin can reconnect without retyping hosts.
      patch.enabled = false;
      patch.imap_password_encrypted = null;
      patch.smtp_password_encrypted = null;
      patch.resend_signing_secret_encrypted = null;
      patch.resend_api_key_encrypted = null;
    } else {
      return NextResponse.json({ error: 'unknown_action' }, { status: 400 });
    }

    const { error } = existing
      ? await db
          .from('email_settings')
          .update(patch)
          .eq('account_id', ctx.accountId)
      : await db.from('email_settings').insert(patch);
    if (error) throw error;

    const { row } = await loadEmailSettings(db, ctx.accountId);
    return NextResponse.json(presentEmailSettings(request, ctx.accountId, row));
  } catch (err) {
    return toErrorResponse(err);
  }
}
