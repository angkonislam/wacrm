// [CUSTOM — Angkon's fork] Chatwoot-gap #5: Email settings panel.
// Owner/admin only: Resend inbound webhook (live-ready path) +
// IMAP/SMTP mailbox config. Secrets are write-only here — the
// API returns has-secret booleans + a fixed mask, never the
// value; a blank secret field keeps the saved secret. IMAP
// "Sync now" is an honest stub (button explains, connects to
// nothing). Nothing connects or sends from this panel.

'use client';

import { useCallback, useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Copy, Loader2, Mail, RefreshCw } from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

interface EmailSettings {
  pendingMigration: boolean;
  webhookUrl: string;
  enabled: boolean;
  fromAddress: string;
  fromName: string;
  imap: {
    host: string;
    port: number;
    user: string;
    secure: boolean;
    hasPassword: boolean;
    passwordMask: string | null;
  };
  smtp: {
    host: string;
    port: number;
    user: string;
    secure: boolean;
    hasPassword: boolean;
    passwordMask: string | null;
  };
  resend: {
    hasSigningSecret: boolean;
    signingSecretMask: string | null;
    hasApiKey: boolean;
    apiKeyMask: string | null;
    apiKeyFromEnv: boolean;
  };
  status: {
    inboundReady: boolean;
    replyReady: boolean;
    replyVia: 'smtp' | 'resend' | null;
  };
  lastEventAt: string | null;
  lastEventType: string | null;
  lastSyncAt: string | null;
  lastError: string | null;
}

export function EmailSettingsPanel() {
  const t = useTranslations('EmailInbox');
  const locale = useLocale();
  const { canManageMembers } = useAuth();
  const [settings, setSettings] = useState<EmailSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    fromAddress: '',
    fromName: '',
    imapHost: '',
    imapPort: '993',
    imapUser: '',
    imapSecure: true,
    imapPassword: '',
    smtpHost: '',
    smtpPort: '465',
    smtpUser: '',
    smtpSecure: true,
    smtpPassword: '',
    resendSigningSecret: '',
    resendApiKey: '',
  });

  const apply = useCallback((data: EmailSettings) => {
    setSettings(data);
    setForm((prev) => ({
      ...prev,
      fromAddress: data.fromAddress,
      fromName: data.fromName,
      imapHost: data.imap.host,
      imapPort: String(data.imap.port),
      imapUser: data.imap.user,
      imapSecure: data.imap.secure,
      imapPassword: '',
      smtpHost: data.smtp.host,
      smtpPort: String(data.smtp.port),
      smtpUser: data.smtp.user,
      smtpSecure: data.smtp.secure,
      smtpPassword: '',
      resendSigningSecret: '',
      resendApiKey: '',
    }));
  }, []);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/email/settings');
      if (!res.ok) throw new Error(String(res.status));
      apply((await res.json()) as EmailSettings);
    } catch {
      toast.error(t('loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [apply, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const post = async (body: Record<string, unknown>, successKey = 'saved') => {
    setBusy(true);
    try {
      const res = await fetch('/api/email/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        toast.error(
          data.error === 'invalid_fields' ? t('invalidFields') : t('saveFailed')
        );
        return;
      }
      apply((await res.json()) as EmailSettings);
      toast.success(t(successKey));
    } catch {
      toast.error(t('saveFailed'));
    } finally {
      setBusy(false);
    }
  };

  const syncNow = async () => {
    // Honest stub: the endpoint connects to nothing and says so.
    try {
      const res = await fetch('/api/email/sync', { method: 'POST' });
      if (res.status === 501) toast.error(t('imapSyncStub'));
      else if (!res.ok) toast.error(t('saveFailed'));
    } catch {
      toast.error(t('saveFailed'));
    }
  };

  const copy = async (text: string) => {
    await navigator.clipboard.writeText(text);
    toast.success(t('copied'));
  };

  if (loading) {
    return (
      <p className="text-muted-foreground flex items-center gap-2 text-sm">
        <Loader2 className="h-4 w-4 animate-spin" /> {t('loading')}
      </p>
    );
  }
  if (!canManageMembers) {
    return <p className="text-muted-foreground text-sm">{t('adminOnly')}</p>;
  }

  const secretField = (
    id: string,
    label: string,
    value: string,
    onChange: (v: string) => void,
    hasSecret: boolean,
    mask: string | null,
    clearFlag: string
  ) => (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex gap-2">
        <Input
          id={id}
          type="password"
          autoComplete="new-password"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={hasSecret ? (mask ?? '••••••••') : ''}
          className="font-mono"
        />
        {hasSecret && (
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() =>
              void post({ action: 'clear-secret', clearField: clearFlag })
            }
          >
            {t('clearSecret')}
          </Button>
        )}
      </div>
      <p className="text-muted-foreground text-xs">
        {hasSecret ? t('secretSavedHelp') : t('secretHelp')}
      </p>
    </div>
  );

  const status = settings?.status;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          <Mail className="h-5 w-5" /> {t('settingsTitle')}
          <Badge variant={status?.inboundReady ? 'default' : 'secondary'}>
            {status?.inboundReady ? t('inboundReady') : t('inboundNotReady')}
          </Badge>
          <Badge variant={status?.replyReady ? 'default' : 'secondary'}>
            {status?.replyReady
              ? t('replyReady', { via: status.replyVia ?? '' })
              : t('replyNotReady')}
          </Badge>
        </CardTitle>
        <CardDescription>{t('settingsDescription')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {settings?.pendingMigration && (
          <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
            {t('pendingMigration')}
          </p>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="email-from">{t('fromAddress')}</Label>
            <Input
              id="email-from"
              value={form.fromAddress}
              onChange={(e) =>
                setForm({ ...form, fromAddress: e.target.value })
              }
              placeholder="shop@miyardokan.com"
              className="font-mono"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="email-from-name">{t('fromName')}</Label>
            <Input
              id="email-from-name"
              value={form.fromName}
              onChange={(e) => setForm({ ...form, fromName: e.target.value })}
              placeholder="Miya'R Dokan"
            />
          </div>
        </div>

        <div className="space-y-3 border-t pt-4">
          <p className="font-medium">{t('resendTitle')}</p>
          <p className="text-muted-foreground text-xs">{t('resendHelp')}</p>
          <div className="space-y-1.5">
            <Label>{t('webhookUrl')}</Label>
            <div className="flex gap-2">
              <Input
                readOnly
                value={settings?.webhookUrl ?? ''}
                className="font-mono text-xs"
              />
              <Button
                variant="outline"
                size="icon"
                onClick={() => void copy(settings?.webhookUrl ?? '')}
                aria-label={t('copy')}
              >
                <Copy className="h-4 w-4" />
              </Button>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {secretField(
              'email-resend-secret',
              t('resendSigningSecret'),
              form.resendSigningSecret,
              (v) => setForm({ ...form, resendSigningSecret: v }),
              settings?.resend.hasSigningSecret ?? false,
              settings?.resend.signingSecretMask ?? null,
              'clearResendSigningSecret'
            )}
            {secretField(
              'email-resend-key',
              t('resendApiKey'),
              form.resendApiKey,
              (v) => setForm({ ...form, resendApiKey: v }),
              settings?.resend.hasApiKey ?? false,
              settings?.resend.apiKeyMask ?? null,
              'clearResendApiKey'
            )}
          </div>
          {settings?.resend.apiKeyFromEnv && (
            <p className="text-muted-foreground text-xs">
              {t('apiKeyFromEnv')}
            </p>
          )}
        </div>

        <div className="space-y-3 border-t pt-4">
          <p className="font-medium">{t('smtpTitle')}</p>
          <p className="text-muted-foreground text-xs">{t('smtpHelp')}</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="email-smtp-host">{t('host')}</Label>
              <Input
                id="email-smtp-host"
                value={form.smtpHost}
                onChange={(e) => setForm({ ...form, smtpHost: e.target.value })}
                placeholder="smtp.example.com"
                className="font-mono"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="email-smtp-port">{t('port')}</Label>
              <Input
                id="email-smtp-port"
                inputMode="numeric"
                value={form.smtpPort}
                onChange={(e) => setForm({ ...form, smtpPort: e.target.value })}
                className="font-mono"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="email-smtp-user">{t('username')}</Label>
              <Input
                id="email-smtp-user"
                value={form.smtpUser}
                onChange={(e) => setForm({ ...form, smtpUser: e.target.value })}
                className="font-mono"
              />
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Switch
              checked={form.smtpSecure}
              onCheckedChange={(v) => setForm({ ...form, smtpSecure: v })}
            />
            {t('smtpSecure')}
          </label>
          {secretField(
            'email-smtp-password',
            t('password'),
            form.smtpPassword,
            (v) => setForm({ ...form, smtpPassword: v }),
            settings?.smtp.hasPassword ?? false,
            settings?.smtp.passwordMask ?? null,
            'clearSmtpPassword'
          )}
        </div>

        <div className="space-y-3 border-t pt-4">
          <p className="font-medium">{t('imapTitle')}</p>
          <p className="text-muted-foreground text-xs">{t('imapHelp')}</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="email-imap-host">{t('host')}</Label>
              <Input
                id="email-imap-host"
                value={form.imapHost}
                onChange={(e) => setForm({ ...form, imapHost: e.target.value })}
                placeholder="imap.example.com"
                className="font-mono"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="email-imap-port">{t('port')}</Label>
              <Input
                id="email-imap-port"
                inputMode="numeric"
                value={form.imapPort}
                onChange={(e) => setForm({ ...form, imapPort: e.target.value })}
                className="font-mono"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="email-imap-user">{t('username')}</Label>
              <Input
                id="email-imap-user"
                value={form.imapUser}
                onChange={(e) => setForm({ ...form, imapUser: e.target.value })}
                className="font-mono"
              />
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Switch
              checked={form.imapSecure}
              onCheckedChange={(v) => setForm({ ...form, imapSecure: v })}
            />
            {t('imapSecure')}
          </label>
          {secretField(
            'email-imap-password',
            t('password'),
            form.imapPassword,
            (v) => setForm({ ...form, imapPassword: v }),
            settings?.imap.hasPassword ?? false,
            settings?.imap.passwordMask ?? null,
            'clearImapPassword'
          )}
          <Button
            variant="outline"
            disabled
            title={t('syncNow')}
            onClick={() => void syncNow()}
          >
            <RefreshCw className="h-4 w-4" /> {t('syncNow')}
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-3 border-t pt-4">
          <Button
            disabled={busy}
            onClick={() => void post({ action: 'save', ...form })}
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {t('save')}
          </Button>
          <label className="flex items-center gap-2 text-sm">
            <Switch
              checked={settings?.enabled ?? false}
              disabled={busy}
              onCheckedChange={(enabled) =>
                void post({ action: 'set-enabled', enabled })
              }
            />
            {t('enabled')}
          </label>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => void post({ action: 'disconnect' }, 'disconnected')}
          >
            {t('disconnect')}
          </Button>
          <span className="text-muted-foreground text-xs">
            {`${t('lastEvent')}: `}
            {settings?.lastEventAt
              ? `${settings.lastEventType ?? ''} · ${new Date(settings.lastEventAt).toLocaleString(locale)}`
              : t('never')}
            {settings?.lastError
              ? ` · ${t('lastError')}: ${settings.lastError}`
              : ''}
          </span>
        </div>

        <div className="space-y-1 border-t pt-4 text-sm">
          <p className="font-medium">{t('setupTitle')}</p>
          <ol className="text-muted-foreground list-decimal space-y-1 pl-5">
            <li>{t('setupStep1')}</li>
            <li>{t('setupStep2')}</li>
            <li>{t('setupStep3')}</li>
            <li>{t('setupStep4')}</li>
            <li>{t('setupStep5')}</li>
            <li>{t('setupStep6')}</li>
          </ol>
        </div>
      </CardContent>
    </Card>
  );
}
