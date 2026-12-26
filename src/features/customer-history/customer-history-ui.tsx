// [CUSTOM — Angkon's fork] Customer History (roadmap #8) UI:
// segment badges, the history section/sheet (summary + timeline +
// order-again), the inbox-panel block, Contacts-page stats, and the
// bulk data loaders behind them. No migration — computed from
// orders/order_items (#1), order_payments (#4), contact_notes,
// conversations and tags. See README.md.
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { History, Loader2, Repeat, StickyNote } from "lucide-react";

import { createClient } from "@/lib/supabase/client";
import { formatCurrency } from "@/lib/currency";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import type { Contact, Tag } from "@/types";
import { isMissingOrdersTable } from "@/features/order-management/logic";
import { OptInBadge } from "@/features/opt-in-out/opt-in-ui";
import { contactOptInStatus } from "@/features/opt-in-out/logic";
import {
  buildTimeline,
  computeCustomerStats,
  lastInteractionAt,
  matchesSegment,
  summarizeCustomer,
  summarizeCustomers,
  type CustomerSegment,
  type CustomerStats,
  type CustomerSummary,
  type HistoryNote,
  type HistoryOrder,
  type HistoryPayment,
} from "./logic";

/**
 * Loading windows (documented in README): account-wide history uses
 * the latest 2,000 orders + 5,000 payment entries — the same style
 * of cap the Orders page (500) and payment summary already use.
 * Per-contact history loads that contact's latest 200 orders.
 */
export const ACCOUNT_ORDERS_WINDOW = 2000;
export const ACCOUNT_PAYMENTS_WINDOW = 5000;
export const CONTACT_ORDERS_WINDOW = 200;
export const SEGMENT_CONTACT_CAP = 1000;

type Supabase = ReturnType<typeof createClient>;

const ORDER_COLUMNS =
  "id, contact_id, order_number, status, currency, total, payment_status, customer_name, customer_phone, customer_address, delivery_charge, discount, courier_name, tracking_number, tracking_url, note, created_at";
const PAYMENT_COLUMNS =
  "id, order_id, kind, amount, method, reference, note, source, paid_at";

function coerceOrder(row: Record<string, unknown>): HistoryOrder {
  const num = (v: unknown) => Number(v) || 0;
  const order = row as unknown as HistoryOrder;
  return {
    ...order,
    total: num(row.total),
    delivery_charge: num(row.delivery_charge),
    discount: num(row.discount),
    items: ((row.items as Record<string, unknown>[] | undefined) ?? []).map(
      (i) => ({
        id: String(i.id ?? ""),
        order_id: String(i.order_id ?? order.id),
        product_name: String(i.product_name ?? ""),
        variant: String(i.variant ?? ""),
        quantity: num(i.quantity),
        unit_price: num(i.unit_price),
        line_total: num(i.line_total),
        product_id: (i.product_id as string | null) ?? null,
      }),
    ),
  };
}

function coercePayment(row: Record<string, unknown>): HistoryPayment {
  return {
    ...(row as unknown as HistoryPayment),
    amount: Number(row.amount) || 0,
  };
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

/** Payment entries for a set of orders, chunked IN queries. */
async function loadPaymentsForOrders(
  supabase: Supabase,
  orderIds: string[],
): Promise<HistoryPayment[]> {
  if (!orderIds.length) return [];
  const results = await Promise.all(
    chunk(orderIds, 100).map((ids) =>
      supabase.from("order_payments").select(PAYMENT_COLUMNS).in("order_id", ids),
    ),
  );
  const payments: HistoryPayment[] = [];
  for (const res of results) {
    // Missing table (pre-#4 window): history still works off the
    // legacy payment_status on orders.
    if (res.error) continue;
    payments.push(
      ...((res.data ?? []) as Record<string, unknown>[]).map(coercePayment),
    );
  }
  return payments;
}

/**
 * Bulk summaries for the contacts on screen: ONE orders query for
 * all of them + chunked payment queries — never N+1 per row.
 * `pending` = orders table not there yet (pre-merge preview).
 */
export async function loadSummariesForContacts(
  contactIds: string[],
): Promise<{ summaries: Map<string, CustomerSummary>; pending: boolean }> {
  if (!contactIds.length) return { summaries: new Map(), pending: false };
  const supabase = createClient();
  const { data, error } = await supabase
    .from("orders")
    .select(ORDER_COLUMNS)
    .in("contact_id", contactIds)
    .order("created_at", { ascending: false })
    .limit(ACCOUNT_ORDERS_WINDOW);
  if (error) {
    if (isMissingOrdersTable(error)) {
      return { summaries: new Map(), pending: true };
    }
    console.error("[customer-history] orders load failed:", error.message);
    return { summaries: new Map(), pending: false };
  }
  const orders = ((data ?? []) as Record<string, unknown>[]).map(coerceOrder);
  const payments = await loadPaymentsForOrders(
    supabase,
    orders.map((o) => o.id),
  );
  return { summaries: summarizeCustomers(orders, payments), pending: false };
}

/**
 * Account-wide history window for segment filtering + stats: latest
 * orders (RLS-scoped, account-filtered when known) + their payment
 * entries in one account query when possible.
 */
export async function loadAccountHistory(accountId?: string | null): Promise<{
  summaries: Map<string, CustomerSummary>;
  orders: HistoryOrder[];
  pending: boolean;
}> {
  const supabase = createClient();
  let ordersQuery = supabase
    .from("orders")
    .select(ORDER_COLUMNS)
    .not("contact_id", "is", null)
    .order("created_at", { ascending: false })
    .limit(ACCOUNT_ORDERS_WINDOW);
  if (accountId) ordersQuery = ordersQuery.eq("account_id", accountId);
  const { data, error } = await ordersQuery;
  if (error) {
    if (isMissingOrdersTable(error)) {
      return { summaries: new Map(), orders: [], pending: true };
    }
    console.error("[customer-history] account orders failed:", error.message);
    return { summaries: new Map(), orders: [], pending: false };
  }
  const orders = ((data ?? []) as Record<string, unknown>[]).map(coerceOrder);

  let payments: HistoryPayment[];
  if (accountId) {
    const res = await supabase
      .from("order_payments")
      .select(PAYMENT_COLUMNS)
      .eq("account_id", accountId)
      .order("paid_at", { ascending: false })
      .limit(ACCOUNT_PAYMENTS_WINDOW);
    payments = res.error
      ? []
      : ((res.data ?? []) as Record<string, unknown>[]).map(coercePayment);
  } else {
    payments = await loadPaymentsForOrders(
      supabase,
      orders.map((o) => o.id),
    );
  }
  return {
    summaries: summarizeCustomers(orders, payments),
    orders,
    pending: false,
  };
}

/**
 * Contact ids in a segment, account-wide (not just the visible
 * page) so the filtered list can feed "Message selected" broadcast
 * targeting. 'new' also includes contacts with zero orders, found
 * by scanning contact ids (latest 5,000). Capped at
 * SEGMENT_CONTACT_CAP matches; see README limitations.
 */
export async function loadSegmentContactIds(
  segment: CustomerSegment,
  accountId?: string | null,
): Promise<{ ids: string[]; pending: boolean }> {
  const { summaries, pending } = await loadAccountHistory(accountId);
  if (pending) return { ids: [], pending: true };

  if (segment !== "new") {
    const ids = [...summaries.values()]
      .filter((s) => matchesSegment(s, segment))
      .map((s) => s.contactId)
      .slice(0, SEGMENT_CONTACT_CAP);
    return { ids, pending: false };
  }

  const supabase = createClient();
  let query = supabase
    .from("contacts")
    .select("id")
    .order("created_at", { ascending: false })
    .limit(5000);
  if (accountId) query = query.eq("account_id", accountId);
  const { data, error } = await query;
  if (error) {
    console.error("[customer-history] contact scan failed:", error.message);
    return { ids: [], pending: false };
  }
  const ids = ((data ?? []) as { id: string }[])
    .map((row) => row.id)
    .filter((id) => matchesSegment(summaries.get(id), "new"))
    .slice(0, SEGMENT_CONTACT_CAP);
  return { ids, pending: false };
}

/** Full contact rows for ids, chunked (segment-filter display). */
export async function fetchContactsByIds(ids: string[]): Promise<Contact[]> {
  if (!ids.length) return [];
  const supabase = createClient();
  const results = await Promise.all(
    chunk(ids, 100).map((part) =>
      supabase.from("contacts").select("*").in("id", part),
    ),
  );
  const rows: Contact[] = [];
  for (const res of results) {
    if (!res.error && res.data) rows.push(...(res.data as Contact[]));
  }
  return rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
}

// ------------------------------------------------------------------
// Badges
// ------------------------------------------------------------------

const SEGMENT_CLASSES: Record<CustomerSegment, string> = {
  new: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
  repeat: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  vip: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  risky: "bg-rose-500/15 text-rose-700 dark:text-rose-400",
  inactive: "bg-muted text-muted-foreground",
};

export function SegmentBadges({
  segments,
}: {
  segments: CustomerSegment[];
}) {
  const t = useTranslations("CustomerHistory");
  if (!segments.length) return null;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {segments.map((segment) => (
        <span
          key={segment}
          className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium whitespace-nowrap ${SEGMENT_CLASSES[segment]}`}
        >
          {t(`segment.${segment}`)}
        </span>
      ))}
    </span>
  );
}

// ------------------------------------------------------------------
// History section (detail tab / sheet body)
// ------------------------------------------------------------------

interface ContactHistoryData {
  summary: CustomerSummary;
  orders: HistoryOrder[];
  payments: HistoryPayment[];
  notes: HistoryNote[];
  tags: Tag[];
  lastInteraction: string | null;
  pending: boolean;
}

async function loadContactHistory(
  contact: Contact,
): Promise<ContactHistoryData> {
  const supabase = createClient();
  const [ordersRes, notesRes, tagsRes, convRes] = await Promise.all([
    supabase
      .from("orders")
      .select(`${ORDER_COLUMNS}, items:order_items(*)`)
      .eq("contact_id", contact.id)
      .order("created_at", { ascending: false })
      .limit(CONTACT_ORDERS_WINDOW),
    supabase
      .from("contact_notes")
      .select("id, note_text, created_at")
      .eq("contact_id", contact.id)
      .order("created_at", { ascending: false })
      .limit(100),
    supabase
      .from("contact_tags")
      .select("tag_id, tags(*)")
      .eq("contact_id", contact.id),
    supabase
      .from("conversations")
      .select("last_message_at, updated_at")
      .eq("contact_id", contact.id)
      .order("updated_at", { ascending: false })
      .limit(5),
  ]);

  const pending = !!ordersRes.error && isMissingOrdersTable(ordersRes.error);
  const orders = ordersRes.error
    ? []
    : ((ordersRes.data ?? []) as Record<string, unknown>[]).map(coerceOrder);
  const payments = await loadPaymentsForOrders(
    supabase,
    orders.map((o) => o.id),
  );
  const notes = (notesRes.data ?? []) as HistoryNote[];
  const tags = ((tagsRes.data ?? []) as Record<string, unknown>[])
    .map((row) => row.tags as Tag | null)
    .filter((tag): tag is Tag => !!tag);
  const convTimes = ((convRes.data ?? []) as Record<string, unknown>[]).flatMap(
    (row) => [row.last_message_at as string | null, row.updated_at as string | null],
  );

  return {
    summary: summarizeCustomer(contact.id, orders, payments),
    orders,
    payments,
    notes,
    tags,
    lastInteraction: lastInteractionAt([
      orders[0]?.created_at,
      notes[0]?.created_at,
      ...convTimes,
    ]),
    pending,
  };
}

export function CustomerHistorySection({ contact }: { contact: Contact }) {
  const t = useTranslations("CustomerHistory");
  const tOrders = useTranslations("Orders");
  const locale = useLocale();
  const [data, setData] = useState<ContactHistoryData | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await loadContactHistory(contact));
    } catch (error) {
      console.error("[customer-history] load failed:", error);
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [contact]);

  useEffect(() => {
    void load();
  }, [load]);

  const timeline = useMemo(
    () =>
      data ? buildTimeline(data.orders, data.payments, data.notes) : [],
    [data],
  );
  const orderById = useMemo(
    () => new Map((data?.orders ?? []).map((o) => [o.id, o])),
    [data],
  );

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        {t("loading")}
      </div>
    );
  }
  if (!data) {
    return <p className="py-4 text-sm text-muted-foreground">{t("loadFailed")}</p>;
  }
  if (data.pending) {
    return <p className="py-4 text-sm text-muted-foreground">{t("pending")}</p>;
  }

  const { summary } = data;
  const fmtDate = (iso: string | null) =>
    iso ? new Date(iso).toLocaleDateString(locale) : t("never");
  const fmtDateTime = (iso: string) =>
    new Date(iso).toLocaleString(locale, {
      dateStyle: "medium",
      timeStyle: "short",
    });
  const pct = (rate: number) =>
    new Intl.NumberFormat(locale, {
      style: "percent",
      maximumFractionDigits: 0,
    }).format(rate);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-1.5">
        <SegmentBadges segments={summary.segments} />
        <OptInBadge status={contactOptInStatus(contact)} />
        {data.tags.map((tag) => (
          <span
            key={tag.id}
            className="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium"
            style={{ backgroundColor: `${tag.color}20`, color: tag.color }}
          >
            {tag.name}
          </span>
        ))}
      </div>

      {summary.totalOrders === 0 ? (
        <div className="rounded-lg border border-border p-3">
          <p className="text-sm font-medium text-foreground">{t("noOrders")}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{t("noOrdersHint")}</p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-2 text-center">
            {(
              [
                ["totalOrders", summary.totalOrders],
                ["delivered", summary.delivered],
                ["inProgress", summary.inProgress],
                ["cancelled", summary.cancelled],
                ["returned", summary.returned],
                ["returnRate", pct(summary.returnRate)],
              ] as const
            ).map(([key, value]) => (
              <div key={key} className="rounded-lg bg-muted/50 px-2 py-2">
                <p className="text-base font-semibold text-foreground">{value}</p>
                <p className="text-[11px] text-muted-foreground">{t(key)}</p>
              </div>
            ))}
          </div>

          {/* Money per currency — MYR and BDT never mixed. */}
          <div className="space-y-2">
            {summary.currencies.map((row) => (
              <div
                key={row.currency}
                className="rounded-lg border border-border p-3 text-sm"
              >
                <p className="mb-1 text-xs font-semibold tracking-wide text-muted-foreground">
                  {row.currency}
                </p>
                <div className="space-y-0.5">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">{t("spent")}</span>
                    <span className="font-medium text-foreground">
                      {formatCurrency(row.spent, row.currency)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">{t("collected")}</span>
                    <span className="text-foreground">
                      {formatCurrency(row.collected, row.currency)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">{t("due")}</span>
                    <span className="text-foreground">
                      {formatCurrency(row.due, row.currency)}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      <div className="space-y-0.5 text-xs text-muted-foreground">
        <p>
          {t("firstOrder")}: {fmtDate(summary.firstOrderAt)} · {t("lastOrder")}:{" "}
          {fmtDate(summary.lastOrderAt)}
        </p>
        <p>
          {t("lastInteraction")}: {fmtDate(data.lastInteraction)}
        </p>
      </div>

      <div>
        <p className="mb-2 text-sm font-medium text-foreground">{t("timeline")}</p>
        {timeline.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t("timelineEmpty")}</p>
        ) : (
          <div className="space-y-2">
            {timeline.map((entry) => {
              if (entry.kind === "order") {
                const order = entry.order;
                return (
                  <div
                    key={entry.id}
                    className="rounded-lg border border-border p-3 text-sm"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Link
                        href={`/orders?order=${order.id}`}
                        className="font-medium text-primary hover:underline"
                      >
                        {order.order_number}
                      </Link>
                      <span className="font-medium text-foreground">
                        {formatCurrency(order.total, order.currency)}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {tOrders(`status.${order.status}`)} ·{" "}
                      {tOrders(`paymentStatus.${order.payment_status}`)}
                      {order.courier_name
                        ? ` · ${order.courier_name}${
                            order.tracking_number
                              ? ` ${order.tracking_number}`
                              : ""
                          }`
                        : ""}{" "}
                      · {fmtDateTime(entry.at)}
                    </p>
                    {(order.items ?? []).length > 0 && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        {(order.items ?? [])
                          .map((i) => `${i.product_name} × ${i.quantity}`)
                          .join(", ")}
                      </p>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      className="mt-2"
                      render={<Link href={`/orders?repeat=${order.id}`} />}
                    >
                      <>
                        <Repeat className="size-3.5" />
                        {t("orderAgain")}
                      </>
                    </Button>
                  </div>
                );
              }
              if (entry.kind === "payment") {
                const payment = entry.payment;
                const order = orderById.get(payment.order_id);
                return (
                  <div
                    key={entry.id}
                    className="rounded-lg bg-muted/50 p-3 text-sm"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-foreground">
                        {payment.kind === "refund"
                          ? t("refundGiven")
                          : t("paymentReceived")}{" "}
                        · {tOrders(`paymentMethod.${payment.method}`)}
                        {order ? ` · ${order.order_number}` : ""}
                      </span>
                      <span className="font-medium text-foreground">
                        {order
                          ? formatCurrency(payment.amount, order.currency)
                          : payment.amount}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {fmtDateTime(entry.at)}
                      {payment.reference ? ` · ${payment.reference}` : ""}
                      {payment.note ? ` · ${payment.note}` : ""}
                    </p>
                  </div>
                );
              }
              return (
                <div key={entry.id} className="rounded-lg bg-muted/50 p-3 text-sm">
                  <p className="flex items-start gap-1.5 text-foreground">
                    <StickyNote className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                    <span className="whitespace-pre-wrap">{entry.note.note_text}</span>
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {fmtDateTime(entry.at)}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export function CustomerHistorySheet({
  contact,
  open,
  onOpenChange,
}: {
  contact: Contact | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("CustomerHistory");
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full overflow-y-auto bg-popover text-popover-foreground sm:max-w-lg"
      >
        <SheetHeader>
          <SheetTitle>{t("historyTitle")}</SheetTitle>
          <SheetDescription>
            {contact?.name || contact?.phone || ""}
          </SheetDescription>
        </SheetHeader>
        <div className="px-4 pb-6">
          {contact && <CustomerHistorySection contact={contact} />}
        </div>
      </SheetContent>
    </Sheet>
  );
}

// ------------------------------------------------------------------
// Inbox contact panel block
// ------------------------------------------------------------------

export function InboxHistoryPanel({ contact }: { contact: Contact }) {
  const t = useTranslations("CustomerHistory");
  const [loadedFor, setLoadedFor] = useState<{
    id: string;
    summary: CustomerSummary | null;
  } | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadSummariesForContacts([contact.id])
      .then(({ summaries }) => {
        if (cancelled) return;
        setLoadedFor({
          id: contact.id,
          summary: summaries.get(contact.id) ?? null,
        });
      })
      .catch(() => {
        if (!cancelled) setLoadedFor({ id: contact.id, summary: null });
      });
    return () => {
      cancelled = true;
    };
  }, [contact.id]);

  const loaded = loadedFor?.id === contact.id;
  const summary = loaded ? loadedFor.summary : null;

  const segments = summary?.segments ?? ["new" as CustomerSegment];

  return (
    <div className="mt-4 rounded-lg border border-border p-3">
      <div className="flex items-center gap-2 text-xs font-medium tracking-wider text-muted-foreground uppercase">
        <History className="h-3 w-3" />
        {t("historyTitle")}
      </div>
      {loaded ? (
        <>
          <div className="mt-2">
            <SegmentBadges segments={segments} />
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            {summary && summary.totalOrders > 0
              ? t("ordersSummary", {
                  total: summary.totalOrders,
                  delivered: summary.delivered,
                })
              : t("noOrders")}
          </p>
          {summary?.currencies.map((row) => (
            <p key={row.currency} className="text-xs text-muted-foreground">
              {t("spent")}: {formatCurrency(row.spent, row.currency)}
              {row.due > 0
                ? ` · ${t("due")}: ${formatCurrency(row.due, row.currency)}`
                : ""}
            </p>
          ))}
        </>
      ) : (
        <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 className="size-3 animate-spin" />
          {t("loading")}
        </p>
      )}
      <Button
        size="sm"
        variant="outline"
        className="mt-3 w-full"
        onClick={() => setSheetOpen(true)}
      >
        <History className="size-3.5" />
        {t("viewHistory")}
      </Button>
      <CustomerHistorySheet
        contact={contact}
        open={sheetOpen}
        onOpenChange={setSheetOpen}
      />
    </div>
  );
}

// ------------------------------------------------------------------
// Contacts-page stats (repeat rate + top customers per currency)
// ------------------------------------------------------------------

export function ContactsHistoryStats({
  accountId,
}: {
  accountId?: string | null;
}) {
  const t = useTranslations("CustomerHistory");
  const locale = useLocale();
  const [stats, setStats] = useState<CustomerStats | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { summaries, orders, pending } =
        await loadAccountHistory(accountId);
      if (cancelled || pending || summaries.size === 0) return;
      // Names: order snapshot first, then the contact row itself.
      const names = new Map<string, string>();
      for (const order of orders) {
        if (order.contact_id && order.customer_name && !names.has(order.contact_id)) {
          names.set(order.contact_id, order.customer_name);
        }
      }
      const missing = [...summaries.keys()].filter((id) => !names.has(id));
      if (missing.length) {
        const rows = await fetchContactsByIds(missing.slice(0, 200));
        for (const row of rows) {
          if (row.name) names.set(row.id, row.name);
        }
      }
      if (!cancelled) setStats(computeCustomerStats(summaries, names));
    })().catch((error) =>
      console.error("[customer-history] stats failed:", error),
    );
    return () => {
      cancelled = true;
    };
  }, [accountId]);

  if (!stats) return null;
  const pct = new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 0,
  }).format(stats.repeatRate);

  return (
    <div className="rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <p className="text-sm font-medium text-foreground">{t("statsTitle")}</p>
        <p className="text-xs text-muted-foreground">
          {t("repeatRate")}:{" "}
          <span className="font-semibold text-foreground">{pct}</span>{" "}
          {t("repeatRateDetail", {
            repeat: stats.repeatCustomers,
            total: stats.customersWithOrders,
          })}
        </p>
      </div>
      {stats.topByCurrency.length > 0 && (
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          {stats.topByCurrency.map((group) => (
            <div key={group.currency}>
              <p className="text-xs font-semibold tracking-wide text-muted-foreground">
                {t("topCustomers", { currency: group.currency })}
              </p>
              <ol className="mt-1 space-y-0.5 text-sm">
                {group.customers.map((customer, index) => (
                  <li
                    key={customer.contactId}
                    className="flex items-baseline justify-between gap-2"
                  >
                    <span className="truncate text-foreground">
                      {index + 1}. {customer.name || customer.contactId.slice(0, 8)}
                    </span>
                    <span className="shrink-0 text-muted-foreground">
                      {formatCurrency(customer.spent, group.currency)} ·{" "}
                      {t("ordersCount", { count: customer.deliveredOrders })}
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      )}
      <p className="mt-2 text-[11px] text-muted-foreground">
        {t("windowNote", { count: ACCOUNT_ORDERS_WINDOW })}
      </p>
    </div>
  );
}
