// [CUSTOM — Angkon's fork]
// Reports page (Chatwoot-gap #4): date-range filter + staff /
// channel / sales / broadcast / CSAT sections, all computed by
// GET /api/reports from existing tables. Viewer read-only; the
// CSAT auto-send toggle is admin-only (server enforces too).

'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { BarChart3, Loader2, Star } from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { formatCurrency } from '@/lib/currency';
import type { RangePreset } from './logic';

interface DurationStats {
  count: number;
  medianMinutes: number | null;
  avgMinutes: number | null;
}
interface StaffRow {
  userId: string;
  name: string | null;
  role: string | null;
  replies: number;
  firstResponse: DurationStats;
}
interface ChannelRow {
  channel: string;
  conversationsStarted: number;
  inbound: number;
  outbound: number;
  resolvedInRange: number;
  statusCounts: { open: number; pending: number; closed: number };
}
interface SalesRow {
  currency: string;
  orders: number;
  salesTotal: number;
  delivered: number;
  cancelledOrReturned: number;
  collectedNet: number;
}
interface ReportData {
  truncated: boolean;
  staff: StaffRow[];
  firstResponseOverall: DurationStats;
  channels: ChannelRow[];
  sales: SalesRow[];
  broadcasts: {
    broadcasts: number;
    recipients: number;
    sent: number;
    delivered: number;
    read: number;
    replied: number;
    failed: number;
    deliveryRate: number | null;
    readRate: number | null;
    replyRate: number | null;
  };
  csat: {
    requestsSent: number;
    responses: number;
    responseRate: number | null;
    average: number | null;
    distribution: number[];
    recent: {
      rating: number;
      comment: string | null;
      channel: string;
      source: string;
      createdAt: string;
    }[];
  } | null;
  csatPendingMigration: boolean;
  csatAutoSendOnClose: boolean;
}

const CHANNEL_LABEL_KEYS: Record<string, string> = {
  whatsapp: 'channelWhatsapp',
  facebook: 'channelFacebook',
  instagram: 'channelInstagram',
  tiktok: 'channelTiktok',
  website: 'channelWebsite',
  email: 'channelEmail', // [CUSTOM EDIT] audit
};

export function ReportsPage() {
  const t = useTranslations('Reports');
  const { canManageMembers } = useAuth();
  const [preset, setPreset] = useState<RangePreset>('30d');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [data, setData] = useState<ReportData | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [autoSend, setAutoSend] = useState(false);

  const load = useCallback(
    async (nextPreset: RangePreset, from: string, to: string) => {
      setLoading(true);
      setFailed(false);
      try {
        const params = new URLSearchParams({ preset: nextPreset });
        if (nextPreset === 'custom' && from && to) {
          // Custom dates are inclusive local days.
          params.set('from', new Date(`${from}T00:00:00`).toISOString());
          const end = new Date(`${to}T00:00:00`);
          end.setDate(end.getDate() + 1);
          params.set('to', end.toISOString());
        } else if (nextPreset === 'today') {
          const start = new Date();
          start.setHours(0, 0, 0, 0);
          params.set('from', start.toISOString());
          params.set('to', new Date().toISOString());
        }
        const res = await fetch(`/api/reports?${params.toString()}`);
        if (!res.ok) throw new Error(String(res.status));
        const json = (await res.json()) as ReportData;
        setData(json);
        setAutoSend(json.csatAutoSendOnClose);
      } catch {
        setFailed(true);
      } finally {
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    void load('30d', '', '');
  }, [load]);

  const pickPreset = (next: RangePreset) => {
    setPreset(next);
    if (next !== 'custom') void load(next, '', '');
  };

  const toggleAutoSend = async (value: boolean) => {
    setAutoSend(value);
    try {
      const res = await fetch('/api/reports/csat/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoSendOnClose: value }),
      });
      if (!res.ok) throw new Error(String(res.status));
      toast.success(t('autoSendSaved'));
    } catch {
      setAutoSend(!value);
      toast.error(t('autoSendFailed'));
    }
  };

  const formatMinutes = (value: number | null): string => {
    if (value === null) return t('notAvailable');
    if (value < 60) return t('minutes', { value: Math.round(value) });
    return t('hoursMinutes', {
      hours: Math.floor(value / 60),
      minutes: Math.round(value % 60),
    });
  };
  const formatRate = (value: number | null): string =>
    value === null ? t('notAvailable') : `${Math.round(value * 100)}%`;

  const presets: { value: RangePreset; label: string }[] = [
    { value: 'today', label: t('rangeToday') },
    { value: '7d', label: t('range7d') },
    { value: '30d', label: t('range30d') },
    { value: 'custom', label: t('rangeCustom') },
  ];

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 p-4 sm:p-6">
      <div>
        <h1 className="flex items-center gap-2 text-xl font-semibold">
          <BarChart3 className="h-5 w-5" /> {t('title')}
        </h1>
        <p className="text-muted-foreground mt-1 text-sm">{t('subtitle')}</p>
      </div>

      <div className="flex flex-wrap items-end gap-2">
        {presets.map((p) => (
          <Button
            key={p.value}
            variant={preset === p.value ? 'default' : 'outline'}
            size="sm"
            onClick={() => pickPreset(p.value)}
          >
            {p.label}
          </Button>
        ))}
        {preset === 'custom' && (
          <>
            <div className="space-y-1">
              <Label htmlFor="reports-from">{t('from')}</Label>
              <Input
                id="reports-from"
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="reports-to">{t('to')}</Label>
              <Input
                id="reports-to"
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
              />
            </div>
            <Button
              size="sm"
              disabled={!customFrom || !customTo}
              onClick={() => void load('custom', customFrom, customTo)}
            >
              {t('apply')}
            </Button>
          </>
        )}
      </div>

      {loading && (
        <p className="text-muted-foreground flex items-center gap-2 text-sm">
          <Loader2 className="h-4 w-4 animate-spin" /> {t('loading')}
        </p>
      )}
      {failed && !loading && (
        <p className="text-destructive text-sm">{t('loadFailed')}</p>
      )}

      {data && !loading && (
        <>
          {data.truncated && (
            <p className="border-border bg-muted rounded-md border px-3 py-2 text-sm">
              {t('truncated')}
            </p>
          )}

          {/* Staff */}
          <Card>
            <CardHeader>
              <CardTitle>{t('staffTitle')}</CardTitle>
              <CardDescription>
                {t('overall')}: {t('median')}{' '}
                {formatMinutes(data.firstResponseOverall.medianMinutes)} ·{' '}
                {t('average')}{' '}
                {formatMinutes(data.firstResponseOverall.avgMinutes)} ·{' '}
                {t('episodes')}: {data.firstResponseOverall.count}
              </CardDescription>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-muted-foreground border-b text-left">
                    <th className="py-2 pr-4 font-medium">{t('staff')}</th>
                    <th className="py-2 pr-4 font-medium">{t('replies')}</th>
                    <th className="py-2 pr-4 font-medium">
                      {t('firstResponse')} ({t('median')})
                    </th>
                    <th className="py-2 pr-4 font-medium">
                      {t('firstResponse')} ({t('average')})
                    </th>
                    <th className="py-2 font-medium">{t('episodes')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.staff.map((s) => (
                    <tr key={s.userId} className="border-b last:border-0">
                      <td className="py-2 pr-4">
                        {s.userId === 'unknown'
                          ? t('unknownStaff')
                          : (s.name ?? s.userId)}
                      </td>
                      <td className="py-2 pr-4">{s.replies}</td>
                      <td className="py-2 pr-4">
                        {formatMinutes(s.firstResponse.medianMinutes)}
                      </td>
                      <td className="py-2 pr-4">
                        {formatMinutes(s.firstResponse.avgMinutes)}
                      </td>
                      <td className="py-2">{s.firstResponse.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {data.staff.every((s) => s.replies === 0) && (
                <p className="text-muted-foreground pt-2 text-sm">
                  {t('noStaff')}
                </p>
              )}
            </CardContent>
          </Card>

          {/* Channels */}
          <Card>
            <CardHeader>
              <CardTitle>{t('channelsTitle')}</CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-muted-foreground border-b text-left">
                    <th className="py-2 pr-4 font-medium">{t('channel')}</th>
                    <th className="py-2 pr-4 font-medium">{t('started')}</th>
                    <th className="py-2 pr-4 font-medium">{t('inbound')}</th>
                    <th className="py-2 pr-4 font-medium">{t('outbound')}</th>
                    <th className="py-2 pr-4 font-medium">{t('resolved')}</th>
                    <th className="py-2 pr-4 font-medium">{t('statusOpen')}</th>
                    <th className="py-2 pr-4 font-medium">
                      {t('statusPending')}
                    </th>
                    <th className="py-2 font-medium">{t('statusClosed')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.channels.map((c) => (
                    <tr key={c.channel} className="border-b last:border-0">
                      <td className="py-2 pr-4">
                        {t(CHANNEL_LABEL_KEYS[c.channel] ?? 'channel')}
                      </td>
                      <td className="py-2 pr-4">{c.conversationsStarted}</td>
                      <td className="py-2 pr-4">{c.inbound}</td>
                      <td className="py-2 pr-4">{c.outbound}</td>
                      <td className="py-2 pr-4">{c.resolvedInRange}</td>
                      <td className="py-2 pr-4">{c.statusCounts.open}</td>
                      <td className="py-2 pr-4">{c.statusCounts.pending}</td>
                      <td className="py-2">{c.statusCounts.closed}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>

          {/* Sales */}
          <Card>
            <CardHeader>
              <CardTitle>{t('salesTitle')}</CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              {data.sales.length === 0 ? (
                <p className="text-muted-foreground text-sm">{t('noSales')}</p>
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-muted-foreground border-b text-left">
                      <th className="py-2 pr-4 font-medium">{t('currency')}</th>
                      <th className="py-2 pr-4 font-medium">{t('orders')}</th>
                      <th className="py-2 pr-4 font-medium">
                        {t('salesTotal')}
                      </th>
                      <th className="py-2 pr-4 font-medium">
                        {t('delivered')}
                      </th>
                      <th className="py-2 pr-4 font-medium">
                        {t('cancelledReturned')}
                      </th>
                      <th className="py-2 font-medium">{t('collectedNet')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.sales.map((s) => (
                      <tr key={s.currency} className="border-b last:border-0">
                        <td className="py-2 pr-4 font-medium">{s.currency}</td>
                        <td className="py-2 pr-4">{s.orders}</td>
                        <td className="py-2 pr-4">
                          {formatCurrency(s.salesTotal, s.currency)}
                        </td>
                        <td className="py-2 pr-4">{s.delivered}</td>
                        <td className="py-2 pr-4">{s.cancelledOrReturned}</td>
                        <td className="py-2">
                          {formatCurrency(s.collectedNet, s.currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>

          {/* Broadcasts */}
          <Card>
            <CardHeader>
              <CardTitle>{t('broadcastTitle')}</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
                {[
                  [t('broadcasts'), data.broadcasts.broadcasts],
                  [t('recipients'), data.broadcasts.recipients],
                  [t('sent'), data.broadcasts.sent],
                  [t('delivered'), data.broadcasts.delivered],
                  [t('read'), data.broadcasts.read],
                  [t('replied'), data.broadcasts.replied],
                  [t('failed'), data.broadcasts.failed],
                  [t('deliveryRate'), formatRate(data.broadcasts.deliveryRate)],
                  [t('readRate'), formatRate(data.broadcasts.readRate)],
                  [t('replyRate'), formatRate(data.broadcasts.replyRate)],
                ].map(([label, value]) => (
                  <div key={String(label)}>
                    <p className="text-muted-foreground">{label}</p>
                    <p className="text-lg font-semibold">{value}</p>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          {/* CSAT */}
          <Card>
            <CardHeader>
              <CardTitle>{t('csatTitle')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {data.csatPendingMigration || !data.csat ? (
                <p className="text-muted-foreground text-sm">
                  {t('pendingCsat')}
                </p>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
                    <div>
                      <p className="text-muted-foreground">
                        {t('csatAverage')}
                      </p>
                      <p className="flex items-center gap-1 text-lg font-semibold">
                        <Star className="h-4 w-4" />
                        {data.csat.average === null
                          ? t('notAvailable')
                          : data.csat.average.toFixed(2)}
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">{t('responses')}</p>
                      <p className="text-lg font-semibold">
                        {data.csat.responses}
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">
                        {t('requestsSent')}
                      </p>
                      <p className="text-lg font-semibold">
                        {data.csat.requestsSent}
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">
                        {t('responseRate')}
                      </p>
                      <p className="text-lg font-semibold">
                        {formatRate(data.csat.responseRate)}
                      </p>
                    </div>
                  </div>
                  <div>
                    <p className="mb-2 text-sm font-medium">
                      {t('distribution')}
                    </p>
                    <div className="space-y-1">
                      {[5, 4, 3, 2, 1].map((stars) => {
                        const count = data.csat!.distribution[stars - 1] ?? 0;
                        const pct =
                          data.csat!.responses > 0
                            ? Math.round((count / data.csat!.responses) * 100)
                            : 0;
                        return (
                          <div
                            key={stars}
                            className="flex items-center gap-2 text-sm"
                          >
                            <span className="w-8">{stars}★</span>
                            <div className="bg-muted h-2 flex-1 rounded">
                              <div
                                className="bg-primary h-2 rounded"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <span className="w-10 text-right">{count}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  <div>
                    <p className="mb-2 text-sm font-medium">
                      {t('recentComments')}
                    </p>
                    {data.csat.recent.length === 0 ? (
                      <p className="text-muted-foreground text-sm">
                        {t('noRatings')}
                      </p>
                    ) : (
                      <ul className="space-y-2 text-sm">
                        {data.csat.recent.map((r, i) => (
                          <li key={i} className="border-b pb-2 last:border-0">
                            <span className="font-medium">{r.rating}★</span>{' '}
                            <span className="text-muted-foreground">
                              {t(CHANNEL_LABEL_KEYS[r.channel] ?? 'channel')} ·{' '}
                              {r.source === 'keyword'
                                ? t('viaKeyword')
                                : t('viaLink')}{' '}
                              · {new Date(r.createdAt).toLocaleDateString()}
                            </span>
                            {r.comment && <p className="mt-1">{r.comment}</p>}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </>
              )}
              <div className="flex items-start justify-between gap-4 border-t pt-4">
                <div>
                  <p className="text-sm font-medium">{t('autoSendToggle')}</p>
                  <p className="text-muted-foreground mt-1 text-sm">
                    {t('autoSendHint')}
                  </p>
                </div>
                <Switch
                  checked={autoSend}
                  disabled={!canManageMembers || data.csatPendingMigration}
                  onCheckedChange={(value) => void toggleAutoSend(value)}
                />
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
