// [CUSTOM — Angkon's fork]
// Automation Rules settings (Chatwoot-gap #3): business hours +
// away message, keyword rule CRUD, and a simulate box that runs
// the shared decision logic locally — it never sends anything.
// Owner/admin edit; agent/viewer see the same panel read-only
// (API + RLS enforce it server-side too).

'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Bot, Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  AUTOMATION_CHANNELS,
  decideAutomation,
  defaultSettings,
  type AutomationChannel,
  type AutomationSettings,
  type ChannelScope,
  type KeywordRule,
  type MatchType,
} from './logic';

interface Payload {
  pendingMigration: boolean;
  settings: AutomationSettings;
  rules: KeywordRule[];
}

const TIMEZONES = [
  'Asia/Kuala_Lumpur',
  'Asia/Dhaka',
  'Asia/Kolkata',
  'Asia/Singapore',
  'Asia/Jakarta',
  'Asia/Bangkok',
  'Asia/Dubai',
  'Europe/London',
  'America/New_York',
  'UTC',
];
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0]; // Monday first
const selectClass =
  'h-9 w-full rounded-lg border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary disabled:cursor-not-allowed disabled:opacity-60';

interface RuleForm {
  id: string | null;
  name: string;
  keywords: string;
  matchType: MatchType;
  channelScope: ChannelScope;
  replyText: string;
  enabled: boolean;
  cooldownHours: number;
}

const emptyForm: RuleForm = {
  id: null,
  name: '',
  keywords: '',
  matchType: 'contains',
  channelScope: 'all',
  replyText: '',
  enabled: true,
  cooldownHours: 12,
};

export function AutomationRulesSettingsPanel() {
  const t = useTranslations('AutomationRules');
  const { canEditSettings } = useAuth();
  const readOnly = !canEditSettings;
  const [pendingMigration, setPendingMigration] = useState(false);
  const [settings, setSettings] =
    useState<AutomationSettings>(defaultSettings());
  const [rules, setRules] = useState<KeywordRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<RuleForm>(emptyForm);
  const [simText, setSimText] = useState('');
  const [simChannel, setSimChannel] = useState<AutomationChannel>('whatsapp');
  const [simWhen, setSimWhen] = useState('');
  const [simResult, setSimResult] = useState<string | null>(null);

  const apply = useCallback((data: Payload) => {
    setPendingMigration(data.pendingMigration);
    setSettings(data.settings);
    setRules(data.rules);
  }, []);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/automation-rules');
      if (!res.ok) throw new Error(String(res.status));
      apply((await res.json()) as Payload);
    } catch {
      toast.error(t('loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [apply, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const mutate = async (init: RequestInit, url = '/api/automation-rules') => {
    setBusy(true);
    try {
      const res = await fetch(url, init);
      if (!res.ok) throw new Error(String(res.status));
      apply((await res.json()) as Payload);
      toast.success(t('saved'));
      return true;
    } catch {
      toast.error(t('saveFailed'));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const saveSettings = () =>
    void mutate({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'save-settings', ...settings }),
    });

  const saveRule = async () => {
    const ok = await mutate({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'save-rule', ...form }),
    });
    if (ok) setForm(emptyForm);
  };

  const deleteRule = (id: string) =>
    void mutate(
      { method: 'DELETE' },
      `/api/automation-rules?id=${encodeURIComponent(id)}`
    );

  const timezoneOptions = useMemo(
    () =>
      TIMEZONES.includes(settings.timezone)
        ? TIMEZONES
        : [settings.timezone, ...TIMEZONES],
    [settings.timezone]
  );

  const simulate = () => {
    const when = simWhen ? new Date(simWhen) : new Date();
    const decision = decideAutomation({
      settings,
      rules,
      channel: simChannel,
      text: simText,
      now: Number.isNaN(when.getTime()) ? new Date() : when,
    });
    if (decision.action === 'keyword') {
      setSimResult(
        t('simKeyword', { name: decision.rule.name, reply: decision.replyText })
      );
    } else if (decision.action === 'away') {
      setSimResult(t('simAway', { reply: decision.replyText }));
    } else {
      setSimResult(t(`simNone_${decision.reason}`));
    }
  };

  if (loading) {
    return (
      <p className="text-muted-foreground flex items-center gap-2 text-sm">
        <Loader2 className="h-4 w-4 animate-spin" /> {t('loading')}
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Bot className="h-5 w-5" /> {t('settingsTitle')}
            {settings.awayEnabled ? (
              <Badge>{t('awayOn')}</Badge>
            ) : (
              <Badge variant="secondary">{t('awayOff')}</Badge>
            )}
          </CardTitle>
          <CardDescription>{t('settingsDescription')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {pendingMigration && (
            <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
              {t('pendingMigration')}
            </p>
          )}
          {readOnly && (
            <p className="text-muted-foreground text-sm">{t('adminOnly')}</p>
          )}

          <label className="flex items-center gap-2 text-sm font-medium">
            <Switch
              checked={settings.awayEnabled}
              disabled={readOnly || busy}
              onCheckedChange={(checked) =>
                setSettings((s) => ({ ...s, awayEnabled: checked }))
              }
            />
            {t('awayEnabled')}
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="ar-timezone">{t('timezone')}</Label>
              <select
                id="ar-timezone"
                className={selectClass}
                value={settings.timezone}
                disabled={readOnly || busy}
                onChange={(e) =>
                  setSettings((s) => ({ ...s, timezone: e.target.value }))
                }
              >
                {timezoneOptions.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ar-away-cooldown">{t('awayCooldown')}</Label>
              <Input
                id="ar-away-cooldown"
                type="number"
                min={0}
                max={168}
                value={settings.awayCooldownHours}
                disabled={readOnly || busy}
                onChange={(e) =>
                  setSettings((s) => ({
                    ...s,
                    awayCooldownHours: Number(e.target.value) || 0,
                  }))
                }
              />
              <p className="text-muted-foreground text-xs">
                {t('cooldownHelp')}
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <Label>{t('businessHours')}</Label>
            <p className="text-muted-foreground text-xs">{t('hoursHelp')}</p>
            {DAY_ORDER.map((day) => {
              const entry = settings.hours.find((h) => h.day === day);
              if (!entry) return null;
              const patch = (p: Partial<typeof entry>) =>
                setSettings((s) => ({
                  ...s,
                  hours: s.hours.map((h) =>
                    h.day === day ? { ...h, ...p } : h
                  ),
                }));
              return (
                <div key={day} className="flex flex-wrap items-center gap-2">
                  <label className="flex w-36 items-center gap-2 text-sm">
                    <Switch
                      checked={entry.enabled}
                      disabled={readOnly || busy}
                      onCheckedChange={(checked) => patch({ enabled: checked })}
                    />
                    {t(`day${day}`)}
                  </label>
                  <Input
                    type="time"
                    aria-label={`${t(`day${day}`)} ${t('open')}`}
                    className="w-32"
                    value={entry.open}
                    disabled={readOnly || busy || !entry.enabled}
                    onChange={(e) => patch({ open: e.target.value })}
                  />
                  <span className="text-muted-foreground">–</span>
                  <Input
                    type="time"
                    aria-label={`${t(`day${day}`)} ${t('close')}`}
                    className="w-32"
                    value={entry.close}
                    disabled={readOnly || busy || !entry.enabled}
                    onChange={(e) => patch({ close: e.target.value })}
                  />
                </div>
              );
            })}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="ar-away-message">{t('awayMessage')}</Label>
            <Textarea
              id="ar-away-message"
              rows={3}
              value={settings.awayMessage}
              disabled={readOnly || busy}
              onChange={(e) =>
                setSettings((s) => ({ ...s, awayMessage: e.target.value }))
              }
            />
          </div>

          {!readOnly && (
            <Button disabled={busy} onClick={saveSettings}>
              {t('saveHours')}
            </Button>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('rulesTitle')}</CardTitle>
          <CardDescription>{t('rulesDescription')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {rules.length === 0 ? (
            <p className="text-muted-foreground text-sm">{t('noRules')}</p>
          ) : (
            <ul className="space-y-2">
              {rules.map((rule) => (
                <li
                  key={rule.id}
                  className="flex flex-wrap items-center gap-2 rounded-md border p-3 text-sm"
                >
                  <span className="font-medium">{rule.name}</span>
                  <Badge variant={rule.enabled ? 'default' : 'secondary'}>
                    {rule.enabled ? t('enabled') : t('disabled')}
                  </Badge>
                  <span className="text-muted-foreground">
                    {rule.keywords.join(', ')} · {t(`match_${rule.matchType}`)}{' '}
                    ·{' '}
                    {rule.channelScope === 'all'
                      ? t('scopeAll')
                      : t(`channel_${rule.channelScope}`)}{' '}
                    · {t('cooldownShort', { hours: rule.cooldownHours })}
                  </span>
                  {!readOnly && (
                    <span className="ml-auto flex gap-1">
                      <Button
                        variant="outline"
                        size="icon"
                        aria-label={t('edit')}
                        onClick={() =>
                          setForm({
                            id: rule.id,
                            name: rule.name,
                            keywords: rule.keywords.join(', '),
                            matchType: rule.matchType,
                            channelScope: rule.channelScope,
                            replyText: rule.replyText,
                            enabled: rule.enabled,
                            cooldownHours: rule.cooldownHours,
                          })
                        }
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="outline"
                        size="icon"
                        aria-label={t('delete')}
                        disabled={busy}
                        onClick={() => deleteRule(rule.id)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}

          {!readOnly && (
            <div className="space-y-3 border-t pt-4">
              <p className="text-sm font-medium">
                {form.id ? t('editRule') : t('newRule')}
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="ar-rule-name">{t('ruleName')}</Label>
                  <Input
                    id="ar-rule-name"
                    value={form.name}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, name: e.target.value }))
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ar-rule-keywords">{t('keywords')}</Label>
                  <Input
                    id="ar-rule-keywords"
                    placeholder={t('keywordsPlaceholder')}
                    value={form.keywords}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, keywords: e.target.value }))
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ar-rule-match">{t('matchType')}</Label>
                  <select
                    id="ar-rule-match"
                    className={selectClass}
                    value={form.matchType}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        matchType: e.target.value as MatchType,
                      }))
                    }
                  >
                    <option value="contains">{t('match_contains')}</option>
                    <option value="exact">{t('match_exact')}</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ar-rule-scope">{t('channelScope')}</Label>
                  <select
                    id="ar-rule-scope"
                    className={selectClass}
                    value={form.channelScope}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        channelScope: e.target.value as ChannelScope,
                      }))
                    }
                  >
                    <option value="all">{t('scopeAll')}</option>
                    {AUTOMATION_CHANNELS.map((channel) => (
                      <option key={channel} value={channel}>
                        {t(`channel_${channel}`)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ar-rule-cooldown">{t('ruleCooldown')}</Label>
                  <Input
                    id="ar-rule-cooldown"
                    type="number"
                    min={0}
                    max={168}
                    value={form.cooldownHours}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        cooldownHours: Number(e.target.value) || 0,
                      }))
                    }
                  />
                </div>
                <label className="flex items-center gap-2 self-end pb-2 text-sm">
                  <Switch
                    checked={form.enabled}
                    onCheckedChange={(checked) =>
                      setForm((f) => ({ ...f, enabled: checked }))
                    }
                  />
                  {t('enabled')}
                </label>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ar-rule-reply">{t('replyText')}</Label>
                <Textarea
                  id="ar-rule-reply"
                  rows={3}
                  value={form.replyText}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, replyText: e.target.value }))
                  }
                />
              </div>
              <div className="flex gap-2">
                <Button
                  disabled={
                    busy || !form.keywords.trim() || !form.replyText.trim()
                  }
                  onClick={() => void saveRule()}
                >
                  {form.id ? (
                    <Pencil className="h-4 w-4" />
                  ) : (
                    <Plus className="h-4 w-4" />
                  )}
                  {form.id ? t('saveRule') : t('addRule')}
                </Button>
                {form.id && (
                  <Button variant="outline" onClick={() => setForm(emptyForm)}>
                    {t('cancel')}
                  </Button>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('simulateTitle')}</CardTitle>
          <CardDescription>{t('simulateDescription')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1.5 sm:col-span-1">
              <Label htmlFor="ar-sim-text">{t('simulateText')}</Label>
              <Input
                id="ar-sim-text"
                placeholder={t('simulatePlaceholder')}
                value={simText}
                onChange={(e) => setSimText(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ar-sim-channel">{t('channelScope')}</Label>
              <select
                id="ar-sim-channel"
                className={selectClass}
                value={simChannel}
                onChange={(e) =>
                  setSimChannel(e.target.value as AutomationChannel)
                }
              >
                {AUTOMATION_CHANNELS.map((channel) => (
                  <option key={channel} value={channel}>
                    {t(`channel_${channel}`)}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ar-sim-when">{t('simulateWhen')}</Label>
              <Input
                id="ar-sim-when"
                type="datetime-local"
                value={simWhen}
                onChange={(e) => setSimWhen(e.target.value)}
              />
            </div>
          </div>
          <Button
            variant="outline"
            disabled={!simText.trim()}
            onClick={simulate}
          >
            {t('simulateRun')}
          </Button>
          {simResult && (
            <p className="bg-muted/40 rounded-md border p-3 text-sm">
              {simResult}
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
