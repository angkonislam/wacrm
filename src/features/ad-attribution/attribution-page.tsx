// [CUSTOM — Angkon's fork] Ad Attribution page (standalone
// /attribution). NOTE merge order: the Reports page (migration 089)
// is a parallel unmerged PR, so this report ships standalone for
// now; it can become a Reports section after both merge.
// Data: migration 094 (orders.attribution + ad_spend). Until it
// applies (merge to main) the page shows a pending state and still
// lists orders as unattributed — PR previews share the live DB.
// Money is always per currency (MYR/BDT never mixed); ad spend is
// admin-only (RLS + UI), other members see metrics without spend.
'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Download, Loader2, Pencil, Plus, Target, Trash2 } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { CURRENCIES, formatCurrency } from '@/lib/currency';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  aggregateAttribution,
  buildAttributionCsv,
  campaignList,
  isMissingAttribution,
  parseAttributionInput,
  UNATTRIBUTED,
  type AdSpendEntry,
  type AttributionDimension,
  type AttributionOrder,
} from './logic';

interface SpendRow extends AdSpendEntry {
  id: string;
  note: string | null;
}

function dayInput(offsetDays: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

const pct = (rate: number) => `${(rate * 100).toFixed(1)}%`;

export function AttributionPage() {
  const t = useTranslations('Attribution');
  const { accountId, user, defaultCurrency, canManageMembers } = useAuth();
  const isAdmin = canManageMembers; // owner/admin

  const [orders, setOrders] = useState<AttributionOrder[]>([]);
  const [spend, setSpend] = useState<SpendRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [pendingMigration, setPendingMigration] = useState(false);
  const [dimension, setDimension] = useState<AttributionDimension>('campaign');
  const [from, setFrom] = useState(dayInput(-29));
  const [to, setTo] = useState(dayInput(0));
  const [campaignFilter, setCampaignFilter] = useState('all');

  // Ad-spend form (admin)
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formCampaign, setFormCampaign] = useState('');
  const [formStart, setFormStart] = useState(dayInput(-29));
  const [formEnd, setFormEnd] = useState(dayInput(0));
  const [formAmount, setFormAmount] = useState(0);
  const [formCurrency, setFormCurrency] = useState(defaultCurrency);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!accountId) return;
    setLoading(true);
    const supabase = createClient();
    const rangeStart = `${from}T00:00:00.000Z`;
    const rangeEnd = `${to}T23:59:59.999Z`;

    let ordersRes = await supabase
      .from('orders')
      .select('status, currency, total, created_at, attribution')
      .eq('account_id', accountId)
      .gte('created_at', rangeStart)
      .lte('created_at', rangeEnd)
      .order('created_at', { ascending: false })
      .limit(5000);
    let pending = false;
    if (ordersRes.error && isMissingAttribution(ordersRes.error)) {
      // Pre-094: attribution column absent — show orders unattributed.
      pending = true;
      ordersRes = (await supabase
        .from('orders')
        .select('status, currency, total, created_at')
        .eq('account_id', accountId)
        .gte('created_at', rangeStart)
        .lte('created_at', rangeEnd)
        .order('created_at', { ascending: false })
        .limit(5000)) as unknown as typeof ordersRes;
    }
    if (ordersRes.error) {
      toast.error(t('loadFailed'));
      setOrders([]);
    } else {
      setOrders(
        ((ordersRes.data ?? []) as Record<string, unknown>[]).map((row) => ({
          status: String(row.status ?? ''),
          currency: String(row.currency ?? 'USD'),
          total: Number(row.total) || 0,
          created_at: String(row.created_at ?? ''),
          attribution: parseAttributionInput(row.attribution),
        }))
      );
    }

    if (isAdmin) {
      const spendRes = await supabase
        .from('ad_spend')
        .select('*')
        .eq('account_id', accountId)
        .order('period_start', { ascending: false })
        .limit(1000);
      if (spendRes.error) {
        if (isMissingAttribution(spendRes.error)) pending = true;
        setSpend([]);
      } else {
        setSpend(
          ((spendRes.data ?? []) as Record<string, unknown>[]).map((row) => ({
            id: String(row.id),
            campaign: String(row.campaign ?? ''),
            period_start: String(row.period_start ?? '').slice(0, 10),
            period_end: String(row.period_end ?? '').slice(0, 10),
            amount: Number(row.amount) || 0,
            currency: String(row.currency ?? 'MYR'),
            note: (row.note as string | null) ?? null,
          }))
        );
      }
    } else {
      setSpend([]);
    }
    setPendingMigration(pending);
    setLoading(false);
  }, [accountId, from, to, isAdmin, t]);

  useEffect(() => {
    // Data fetch on mount / range change (house pattern).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const campaigns = useMemo(() => campaignList(orders, spend), [orders, spend]);

  const rows = useMemo(() => {
    const filtered =
      campaignFilter === 'all'
        ? orders
        : orders.filter(
            (o) =>
              (o.attribution?.utm_campaign ?? UNATTRIBUTED).toLowerCase() ===
              campaignFilter.toLowerCase()
          );
    return aggregateAttribution(filtered, spend, dimension, { from, to });
  }, [orders, spend, dimension, from, to, campaignFilter]);

  const totalsByCurrency = useMemo(() => {
    const map = new Map<
      string,
      { orders: number; delivered: number; revenue: number; spend: number }
    >();
    for (const row of rows) {
      const entry = map.get(row.currency) ?? {
        orders: 0,
        delivered: 0,
        revenue: 0,
        spend: 0,
      };
      entry.orders += row.orders;
      entry.delivered += row.delivered;
      entry.revenue += row.deliveredRevenue;
      entry.spend += row.spend ?? 0;
      map.set(row.currency, entry);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [rows]);

  function exportCsv() {
    const csv = buildAttributionCsv(rows, dimension);
    // BOM so Excel renders Bangla campaign names correctly.
    const blob = new Blob(['\uFEFF' + csv], {
      type: 'text/csv;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `attribution-${dimension}-${from}-to-${to}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function resetSpendForm() {
    setEditingId(null);
    setFormCampaign('');
    setFormStart(from);
    setFormEnd(to);
    setFormAmount(0);
    setFormCurrency(defaultCurrency);
  }

  async function saveSpend() {
    if (!accountId || !formCampaign.trim() || formAmount < 0) {
      toast.error(t('spendInvalid'));
      return;
    }
    if (formEnd < formStart) {
      toast.error(t('spendInvalid'));
      return;
    }
    setSaving(true);
    const supabase = createClient();
    const fields = {
      campaign: formCampaign.trim(),
      period_start: formStart,
      period_end: formEnd,
      amount: formAmount,
      currency: formCurrency,
    };
    const { error } = editingId
      ? await supabase
          .from('ad_spend')
          .update(fields)
          .eq('id', editingId)
          .eq('account_id', accountId)
      : await supabase.from('ad_spend').insert({
          account_id: accountId,
          created_by: user?.id ?? null,
          ...fields,
        });
    setSaving(false);
    if (error) {
      toast.error(
        isMissingAttribution(error) ? t('pendingNote') : t('spendSaveFailed')
      );
      return;
    }
    toast.success(t('spendSaved'));
    resetSpendForm();
    await load();
  }

  async function deleteSpend(id: string) {
    if (!accountId) return;
    const { error } = await createClient()
      .from('ad_spend')
      .delete()
      .eq('id', id)
      .eq('account_id', accountId);
    if (error) {
      toast.error(t('spendSaveFailed'));
      return;
    }
    if (editingId === id) resetSpendForm();
    await load();
  }

  return (
    <div className="space-y-4 p-4">
      <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
        <Target className="h-6 w-6" /> {t('pageTitle')}
      </h1>
      <p className="text-muted-foreground max-w-3xl text-sm">{t('help')}</p>
      {pendingMigration && (
        <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          {t('pendingNote')}
        </p>
      )}

      <div className="flex flex-wrap items-end gap-3">
        <div>
          <Label htmlFor="attr-from">{t('from')}</Label>
          <Input
            id="attr-from"
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="attr-to">{t('to')}</Label>
          <Input
            id="attr-to"
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </div>
        <div>
          <Label>{t('groupBy')}</Label>
          <Select
            value={dimension}
            onValueChange={(v) => v && setDimension(v as AttributionDimension)}
          >
            <SelectTrigger className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="campaign">{t('campaign')}</SelectItem>
              <SelectItem value="source">{t('source')}</SelectItem>
              <SelectItem value="medium">{t('medium')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label>{t('campaignFilter')}</Label>
          <Select
            value={campaignFilter}
            onValueChange={(v) => v && setCampaignFilter(v)}
          >
            <SelectTrigger className="w-52">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('allCampaigns')}</SelectItem>
              {campaigns.map((campaign) => (
                <SelectItem key={campaign} value={campaign}>
                  {campaign}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button
          variant="outline"
          onClick={exportCsv}
          disabled={rows.length === 0}
        >
          <Download className="size-4" /> {t('exportCsv')}
        </Button>
        {loading && <Loader2 className="size-5 animate-spin" />}
      </div>

      {totalsByCurrency.length > 0 && (
        <div className="flex flex-wrap gap-3">
          {totalsByCurrency.map(([currency, totals]) => (
            <Card key={currency} className="min-w-52">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">
                  {currency} · {t('deliveredRevenue')}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-1 text-sm">
                <p className="text-xl font-semibold">
                  {formatCurrency(totals.revenue, currency)}
                </p>
                <p className="text-muted-foreground">
                  {t('orders')}: {totals.orders} · {t('delivered')}:{' '}
                  {totals.delivered}
                  {isAdmin && totals.spend > 0
                    ? ` · ${t('adSpend')}: ${formatCurrency(totals.spend, currency)}`
                    : ''}
                </p>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{t('reportTitle')}</CardTitle>
          <CardDescription>{t('reportHelp')}</CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {rows.length === 0 && !loading ? (
            <p className="text-muted-foreground text-sm">{t('noData')}</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t(dimension)}</TableHead>
                  <TableHead>{t('currency')}</TableHead>
                  <TableHead className="text-right">{t('orders')}</TableHead>
                  <TableHead className="text-right">{t('confirmed')}</TableHead>
                  <TableHead className="text-right">{t('delivered')}</TableHead>
                  <TableHead className="text-right">
                    {t('cancelledReturned')}
                  </TableHead>
                  <TableHead className="text-right">
                    {t('deliveredRevenue')}
                  </TableHead>
                  <TableHead className="text-right">
                    {t('confirmationRate')}
                  </TableHead>
                  <TableHead className="text-right">
                    {t('returnRate')}
                  </TableHead>
                  <TableHead className="text-right">{t('adSpend')}</TableHead>
                  <TableHead className="text-right">
                    {t('costPerDelivered')}
                  </TableHead>
                  <TableHead className="text-right">{t('roas')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={`${row.key}-${row.currency}`}>
                    <TableCell className="font-medium">
                      {row.key === UNATTRIBUTED ? (
                        <Badge variant="secondary">{t('unattributed')}</Badge>
                      ) : (
                        row.key
                      )}
                    </TableCell>
                    <TableCell>{row.currency}</TableCell>
                    <TableCell className="text-right">{row.orders}</TableCell>
                    <TableCell className="text-right">
                      {row.confirmed}
                    </TableCell>
                    <TableCell className="text-right">
                      {row.delivered}
                    </TableCell>
                    <TableCell className="text-right">
                      {row.cancelledReturned}
                      <span className="text-muted-foreground">
                        {' '}
                        ({row.cancelled}/{row.returned})
                      </span>
                    </TableCell>
                    <TableCell className="text-right font-medium">
                      {formatCurrency(row.deliveredRevenue, row.currency)}
                    </TableCell>
                    <TableCell className="text-right">
                      {pct(row.confirmationRate)}
                    </TableCell>
                    <TableCell className="text-right">
                      {pct(row.returnRate)}
                    </TableCell>
                    <TableCell className="text-right">
                      {row.spend === null
                        ? '—'
                        : formatCurrency(row.spend, row.currency)}
                    </TableCell>
                    <TableCell className="text-right">
                      {row.costPerDelivered === null
                        ? '—'
                        : formatCurrency(row.costPerDelivered, row.currency)}
                    </TableCell>
                    <TableCell className="text-right">
                      {row.roas === null ? '—' : `${row.roas.toFixed(2)}×`}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          {dimension !== 'campaign' && (
            <p className="text-muted-foreground mt-2 text-xs">
              {t('spendCampaignOnly')}
            </p>
          )}
        </CardContent>
      </Card>

      {isAdmin ? (
        <Card>
          <CardHeader>
            <CardTitle>{t('spendTitle')}</CardTitle>
            <CardDescription>{t('spendHelp')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <Label htmlFor="spend-campaign">{t('campaign')}</Label>
                <Input
                  id="spend-campaign"
                  value={formCampaign}
                  onChange={(e) => setFormCampaign(e.target.value)}
                  placeholder={t('campaignPlaceholder')}
                  list="attr-campaigns"
                />
                <datalist id="attr-campaigns">
                  {campaigns.map((campaign) => (
                    <option key={campaign} value={campaign} />
                  ))}
                </datalist>
              </div>
              <div>
                <Label htmlFor="spend-start">{t('periodStart')}</Label>
                <Input
                  id="spend-start"
                  type="date"
                  value={formStart}
                  onChange={(e) => setFormStart(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="spend-end">{t('periodEnd')}</Label>
                <Input
                  id="spend-end"
                  type="date"
                  value={formEnd}
                  onChange={(e) => setFormEnd(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="spend-amount">{t('amount')}</Label>
                <Input
                  id="spend-amount"
                  type="number"
                  min={0}
                  step="0.01"
                  value={formAmount}
                  onChange={(e) => setFormAmount(Number(e.target.value) || 0)}
                />
              </div>
              <div>
                <Label>{t('currency')}</Label>
                <Select
                  value={formCurrency}
                  onValueChange={(v) => v && setFormCurrency(v)}
                >
                  <SelectTrigger className="w-36">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CURRENCIES.map((c) => (
                      <SelectItem key={c.code} value={c.code}>
                        {c.code} ({c.symbol})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button onClick={() => void saveSpend()} disabled={saving}>
                {saving ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Plus className="size-4" />
                )}
                {editingId ? t('spendUpdate') : t('spendAdd')}
              </Button>
              {editingId && (
                <Button variant="outline" onClick={resetSpendForm}>
                  {t('cancel')}
                </Button>
              )}
            </div>

            {spend.length === 0 ? (
              <p className="text-muted-foreground text-sm">{t('spendEmpty')}</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('campaign')}</TableHead>
                    <TableHead>{t('period')}</TableHead>
                    <TableHead className="text-right">{t('amount')}</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {spend.map((entry) => (
                    <TableRow key={entry.id}>
                      <TableCell className="font-medium">
                        {entry.campaign}
                      </TableCell>
                      <TableCell>
                        {entry.period_start} → {entry.period_end}
                      </TableCell>
                      <TableCell className="text-right">
                        {formatCurrency(entry.amount, entry.currency)}{' '}
                        {entry.currency}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={t('spendUpdate')}
                          onClick={() => {
                            setEditingId(entry.id);
                            setFormCampaign(entry.campaign);
                            setFormStart(entry.period_start);
                            setFormEnd(entry.period_end);
                            setFormAmount(entry.amount);
                            setFormCurrency(entry.currency);
                          }}
                        >
                          <Pencil className="size-4" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={t('spendDelete')}
                          onClick={() => void deleteSpend(entry.id)}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      ) : (
        <p className="text-muted-foreground text-sm">{t('spendAdminOnly')}</p>
      )}
    </div>
  );
}
