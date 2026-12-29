// [CUSTOM — Angkon's fork] Order Management page (roadmap #1).
// List + create + detail/edit for orders. Data: migration 075
// (orders/order_items). Until that migration applies (merge to
// main), the page shows a friendly pending state — PR previews
// share the live DB, so the tables genuinely don't exist there yet.
"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react"; // [CUSTOM EDIT] useRef: roadmap #8 deep links
import { useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  Copy,
  ExternalLink,
  Loader2,
  MessageSquareText,
  Package,
  Plus,
  Repeat, // [CUSTOM EDIT] Order again (roadmap #8)
  Search,
  ShoppingBag,
  Trash2,
  Truck,
  Wallet,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { CURRENCIES, formatCurrency } from "@/lib/currency";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
// [CUSTOM EDIT] Opt-in/Opt-out (roadmap #6): agreed checkbox.
import { Checkbox } from "@/components/ui/checkbox";
import { setContactOptIn } from "../opt-in-out/opt-in-ui";
import { normalizeOptInStatus } from "../opt-in-out/logic";
// [CUSTOM EDIT] Phone country code: local number + selector.
import { PhoneInput } from "../phone-input/phone-input";
import { normalizeWithCountry } from "../phone-input/logic";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  ORDER_SOURCES,
  ORDER_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  canTransition,
  computeTotals,
  isMissingOrdersTable,
  lineTotal,
  needsConfirm,
  nextStatuses,
  roundMoney,
  type Order,
  type OrderItem,
  type OrderItemInput,
  type OrderStatus,
  type PaymentMethod,
  type PaymentStatus,
} from "./logic";
// [CUSTOM EDIT] Courier Tracking (roadmap #3)
import {
  COURIER_PRESETS,
  buildTrackingUrl,
  daysInTransit,
  findPreset,
  isInTransit,
  isMissingCourierColumn,
  isOverdue,
  trackingMessage,
} from "../courier-tracking/logic";
// [CUSTOM EDIT] Payment Status (roadmap #4)
import {
  PAYMENT_FILTERS,
  amountDue,
  codCollectAmount,
  derivePaidAt,
  derivePaymentStatus,
  effectivePaid,
  isMissingPaymentsTable,
  matchesPaymentFilter,
  paymentBadge,
  summarizePayments,
  totalsByCurrency,
  validatePayment,
  type OrderPayment,
  type PaymentBadge,
  type PaymentFilter,
  type PaymentKind,
} from "../payment-status/logic";
// [CUSTOM EDIT] Product Catalog (roadmap #7)
import {
  isMissingProductColumn,
  isMissingProductsTable,
  type Product,
} from "../product-catalog/logic";
import { applyOrderStockForStatus } from "../product-catalog/stock";
// [CUSTOM EDIT] Customer History (roadmap #8): order-again draft.
import { buildRepeatOrder } from "../customer-history/logic";
// [CUSTOM EDIT] Call Centre Lite: call-to-confirm + call history.
import {
  CallButtons,
  CallHistory,
  QuickLogButton,
} from "../call-centre/call-ui";
// [CUSTOM EDIT] Ad Attribution: optional campaign on manual orders;
// empty = inherit the contact's first touch.
import {
  isMissingAttribution,
  manualCampaignAttribution,
  parseAttributionInput,
  type Attribution,
} from "../ad-attribution/logic";

interface ContactOption {
  id: string;
  name: string | null;
  phone: string;
}

const STATUS_CLASSES: Record<OrderStatus, string> = {
  pending: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  confirmed: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
  shipped: "bg-violet-500/15 text-violet-700 dark:text-violet-400",
  delivered: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  cancelled: "bg-red-500/15 text-red-700 dark:text-red-400",
  returned: "bg-orange-500/15 text-orange-700 dark:text-orange-400",
};

// [CUSTOM EDIT] Payment Status (roadmap #4)
const PAYMENT_BADGE_CLASSES: Record<PaymentBadge, string> = {
  unpaid: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  partial: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
  paid: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  refunded: "bg-orange-500/15 text-orange-700 dark:text-orange-400",
  cod_due: "bg-rose-500/15 text-rose-700 dark:text-rose-400",
};

function coercePayment(row: Record<string, unknown>): OrderPayment {
  return {
    ...(row as unknown as OrderPayment),
    amount: Number(row.amount) || 0,
  };
}

function todayInput(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function coerceOrder(row: Record<string, unknown>): Order {
  const num = (v: unknown) => Number(v) || 0;
  const order = row as unknown as Order;
  return {
    ...order,
    subtotal: num(row.subtotal),
    delivery_charge: num(row.delivery_charge),
    discount: num(row.discount),
    total: num(row.total),
    cod_amount: num(row.cod_amount),
    // [CUSTOM EDIT] Payment Status (roadmap #4)
    amount_paid: num(row.amount_paid),
    items: ((row.items as Record<string, unknown>[] | undefined) ?? []).map(
      (i) => ({
        ...(i as unknown as OrderItem),
        quantity: num(i.quantity),
        unit_price: num(i.unit_price),
        line_total: num(i.line_total),
      }),
    ),
  };
}

const emptyItem = (): OrderItemInput => ({
  product_name: "",
  variant: "",
  quantity: 1,
  unit_price: 0,
});

export function OrdersPage() {
  const t = useTranslations("Orders");
  // [CUSTOM EDIT] Courier Tracking (roadmap #3)
  const tc = useTranslations("Courier");
  // [CUSTOM EDIT] Payment Status (roadmap #4)
  const tp = useTranslations("Payment");
  const tOpt = useTranslations("OptInOut"); // [CUSTOM EDIT] roadmap #6
  const tProd = useTranslations("Products"); // [CUSTOM EDIT] roadmap #7
  const tHist = useTranslations("CustomerHistory"); // [CUSTOM EDIT] roadmap #8
  const tCalls = useTranslations("Calls"); // [CUSTOM EDIT] call centre lite
  const tAttr = useTranslations("Attribution"); // [CUSTOM EDIT] Ad Attribution
  const locale = useLocale();
  const searchParams = useSearchParams();
  const { accountId, user, defaultCurrency } = useAuth();
  const canEdit = useCan("send-messages"); // agent+; viewer read-only

  const [orders, setOrders] = useState<Order[]>([]);
  const [contacts, setContacts] = useState<ContactOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [pendingMigration, setPendingMigration] = useState(false);
  const [search, setSearch] = useState("");
  // [CUSTOM EDIT] Courier Tracking: extra "in-transit" filter chip.
  const [statusFilter, setStatusFilter] = useState<
    OrderStatus | "all" | "in-transit"
  >("all");
  const [courierPending, setCourierPending] = useState(false);
  // [CUSTOM EDIT] Payment Status (roadmap #4)
  const [payments, setPayments] = useState<OrderPayment[]>([]);
  const [paymentPending, setPaymentPending] = useState(false);
  const [paymentFilter, setPaymentFilter] = useState<PaymentFilter>("all");
  // [CUSTOM EDIT] Product Catalog (roadmap #7)
  const [catalog, setCatalog] = useState<Product[]>([]);
  const [catalogPending, setCatalogPending] = useState(false);
  const [catalogSearch, setCatalogSearch] = useState("");
  const [payKind, setPayKind] = useState<PaymentKind>("payment");
  const [payAmount, setPayAmount] = useState(0);
  const [payMethod, setPayMethod] = useState<PaymentMethod>("cod");
  const [payReference, setPayReference] = useState("");
  const [payDate, setPayDate] = useState(todayInput());
  const [payNote, setPayNote] = useState("");
  const [paySaving, setPaySaving] = useState(false);
  const [courierName, setCourierName] = useState("");
  const [trackingNumber, setTrackingNumber] = useState("");
  const [trackingUrl, setTrackingUrl] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [selected, setSelected] = useState<Order | null>(null);
  const [confirmStatus, setConfirmStatus] = useState<OrderStatus | null>(null);
  // [CUSTOM EDIT] Call Centre Lite: refresh order call history after a log.
  const [callRefresh, setCallRefresh] = useState(0);
  const [saving, setSaving] = useState(false);

  // Create-form state
  const [contactMode, setContactMode] = useState<"existing" | "new">("existing");
  const [contactId, setContactId] = useState<string>("");
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [agreedMarketing, setAgreedMarketing] = useState(false); // [CUSTOM EDIT] roadmap #6
  const [address, setAddress] = useState("");
  const [note, setNote] = useState("");
  const [items, setItems] = useState<OrderItemInput[]>([emptyItem()]);
  const [delivery, setDelivery] = useState(0);
  const [discount, setDiscount] = useState(0);
  const [cod, setCod] = useState(0);
  const [codTouched, setCodTouched] = useState(false);
  const [currency, setCurrency] = useState(defaultCurrency);
  const [source, setSource] = useState<string>("manual");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("cod");
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus>("unpaid");
  const [campaign, setCampaign] = useState(""); // [CUSTOM EDIT] Ad Attribution
  const [contactAttribution, setContactAttribution] = useState<
    Record<string, Attribution>
  >({});

  const totals = useMemo(
    () => computeTotals(items, delivery, discount),
    [items, delivery, discount],
  );
  useEffect(() => {
    if (!codTouched) setCod(totals.total);
  }, [totals.total, codTouched]);

  const load = useCallback(async () => {
    if (!accountId) return;
    setLoading(true);
    const supabase = createClient();
    const [ordersRes, contactsRes, paymentsRes, catalogRes, attributionRes] =
      await Promise.all([
      supabase
        .from("orders")
        .select("*, items:order_items(*)")
        .eq("account_id", accountId)
        .order("created_at", { ascending: false })
        .limit(500),
      supabase
        .from("contacts")
        .select("id, name, phone")
        .eq("account_id", accountId)
        .order("name", { ascending: true })
        .limit(1000),
      // [CUSTOM EDIT] Ad Attribution: contact first-touch map for
      // order inheritance. Errors pre-094 and is ignored.
      supabase
        .from("contacts")
        .select("id, attribution")
        .eq("account_id", accountId)
        .not("attribution", "is", null)
        .limit(1000),
      // [CUSTOM EDIT] Payment Status (roadmap #4): the ledger.
      supabase
        .from("order_payments")
        .select("*")
        .eq("account_id", accountId)
        .order("paid_at", { ascending: false })
        .limit(2000),
      // [CUSTOM EDIT] Product Catalog (roadmap #7): picker source.
      supabase
        .from("products")
        .select("*")
        .eq("account_id", accountId)
        .eq("is_active", true)
        .order("name", { ascending: true })
        .limit(1000),
    ]);
    if (ordersRes.error) {
      if (isMissingOrdersTable(ordersRes.error)) {
        setPendingMigration(true);
      } else {
        toast.error(t("loadFailed"));
      }
      setLoading(false);
      return;
    }
    setPendingMigration(false);
    const rows = (ordersRes.data ?? []) as Record<string, unknown>[];
    // [CUSTOM EDIT] Courier Tracking: rows without courier columns
    // mean migration 077 has not applied yet (preview/deploy window).
    setCourierPending(rows.length > 0 && !("courier_name" in rows[0]));
    setOrders(rows.map(coerceOrder));
    // [CUSTOM EDIT] Payment Status: missing table = migration 078
    // pending (preview/deploy window) — Orders keeps working with
    // legacy payment_status badges.
    if (paymentsRes.error) {
      setPaymentPending(isMissingPaymentsTable(paymentsRes.error));
      setPayments([]);
    } else {
      setPaymentPending(false);
      setPayments(
        ((paymentsRes.data ?? []) as Record<string, unknown>[]).map(
          coercePayment,
        ),
      );
    }
    // [CUSTOM EDIT] Product Catalog: missing table = migration 080
    // pending — picker hides, manual items keep working.
    if (catalogRes.error) {
      setCatalogPending(isMissingProductsTable(catalogRes.error));
      setCatalog([]);
    } else {
      setCatalogPending(false);
      setCatalog(
        ((catalogRes.data ?? []) as Record<string, unknown>[]).map((row) => ({
          ...(row as unknown as Product),
          price: Number(row.price) || 0,
          compare_at_price:
            row.compare_at_price == null
              ? null
              : Number(row.compare_at_price) || 0,
          stock_quantity: Number(row.stock_quantity) || 0,
          low_stock_threshold: Number(row.low_stock_threshold) || 0,
        })),
      );
    }
    setContacts((contactsRes.data ?? []) as ContactOption[]);
    // [CUSTOM EDIT] Ad Attribution first-touch map (empty pre-094).
    if (!attributionRes.error) {
      const map: Record<string, Attribution> = {};
      for (const row of (attributionRes.data ?? []) as Record<
        string,
        unknown
      >[]) {
        const parsed = parseAttributionInput(row.attribution);
        if (parsed) map[String(row.id)] = parsed;
      }
      setContactAttribution(map);
    }
    setLoading(false);
  }, [accountId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  // Deep link from Contacts / Inbox: /orders?contact=<id> opens the
  // create form with that customer preselected.
  useEffect(() => {
    const preset = searchParams.get("contact");
    if (preset && canEdit) {
      setContactMode("existing");
      setContactId(preset);
      setCreateOpen(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // [CUSTOM EDIT] Customer History (roadmap #8): timeline deep links.
  // /orders?order=<id> opens that order's detail; /orders?repeat=<id>
  // opens the create form prefilled from it ("Order again" — items +
  // customer copied; status/payment/courier/COD start fresh). Orders
  // older than the 500-row list window are fetched singly.
  const handledDeepLink = useRef<string | null>(null);
  useEffect(() => {
    const orderId = searchParams.get("order");
    const repeatId = searchParams.get("repeat");
    const targetId = repeatId ?? orderId;
    if (!targetId || loading || pendingMigration) return;
    const key = `${repeatId ? "repeat" : "order"}:${targetId}`;
    if (handledDeepLink.current === key) return;
    handledDeepLink.current = key;

    const open = (order: Order) => {
      if (repeatId) {
        if (canEdit) prefillRepeat(order);
      } else {
        setSelected(order);
      }
    };
    const loaded = orders.find((o) => o.id === targetId);
    if (loaded) {
      open(loaded);
      return;
    }
    void (async () => {
      const { data } = await createClient()
        .from("orders")
        .select("*, items:order_items(*)")
        .eq("id", targetId)
        .single();
      if (data) open(coerceOrder(data as Record<string, unknown>));
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, loading, pendingMigration, orders]);

  // [CUSTOM EDIT] Courier Tracking: load the courier form from the
  // order opened in the detail sheet.
  useEffect(() => {
    setCourierName(selected?.courier_name ?? "");
    setTrackingNumber(selected?.tracking_number ?? "");
    setTrackingUrl(selected?.tracking_url ?? "");
    // [CUSTOM EDIT] Payment Status: reset the record form per order.
    setPayKind("payment");
    setPayMethod(selected?.payment_method ?? "cod");
    setPayReference("");
    setPayNote("");
    setPayDate(todayInput());
    if (selected) {
      const entries = payments.filter((e) => e.order_id === selected.id);
      setPayAmount(amountDue(selected.total, effectivePaid(selected, entries)));
    }
  }, [selected?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const counts = useMemo(() => {
    const map = new Map<OrderStatus, number>();
    for (const o of orders) map.set(o.status, (map.get(o.status) ?? 0) + 1);
    return map;
  }, [orders]);

  // [CUSTOM EDIT] Courier Tracking: in-transit count + filter,
  // tracking number/courier included in search.
  const inTransitCount = useMemo(
    () => orders.filter(isInTransit).length,
    [orders],
  );

  // [CUSTOM EDIT] Payment Status (roadmap #4) derived data.
  const entriesByOrder = useMemo(() => {
    const map = new Map<string, OrderPayment[]>();
    for (const e of payments) {
      const list = map.get(e.order_id) ?? [];
      list.push(e);
      map.set(e.order_id, list);
    }
    return map;
  }, [payments]);

  const paymentCounts = useMemo(() => {
    const map = new Map<PaymentFilter, number>();
    for (const f of PAYMENT_FILTERS) {
      map.set(
        f,
        orders.filter((o) =>
          matchesPaymentFilter(o, entriesByOrder.get(o.id) ?? [], f),
        ).length,
      );
    }
    return map;
  }, [orders, entriesByOrder]);

  const paymentSummary = useMemo(
    () => summarizePayments(orders, payments),
    [orders, payments],
  );

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      if (statusFilter === "in-transit") {
        if (!isInTransit(o)) return false;
      } else if (statusFilter !== "all" && o.status !== statusFilter) {
        return false;
      }
      // [CUSTOM EDIT] Payment Status filter chips.
      if (
        !matchesPaymentFilter(o, entriesByOrder.get(o.id) ?? [], paymentFilter)
      ) {
        return false;
      }
      if (!q) return true;
      return [
        o.order_number,
        o.customer_name ?? "",
        o.customer_phone ?? "",
        o.tracking_number ?? "",
        o.courier_name ?? "",
      ]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [orders, search, statusFilter, paymentFilter, entriesByOrder]);

  // [CUSTOM EDIT] Payment Status: totals bar for the filtered view.
  const visibleTotals = useMemo(
    () => totalsByCurrency(visible, entriesByOrder),
    [visible, entriesByOrder],
  );

  // [CUSTOM EDIT] Customer History (roadmap #8): "Order again"
  // prefill. Only customer + items + delivery/discount carry over;
  // payment/courier/status/COD reset (COD follows the new total).
  function prefillRepeat(order: Order) {
    const draft = buildRepeatOrder(order);
    if (draft.contact_id) {
      setContactMode("existing");
      setContactId(draft.contact_id);
      setContacts((prev) =>
        prev.some((c) => c.id === draft.contact_id)
          ? prev
          : [
              ...prev,
              {
                id: draft.contact_id as string,
                name: draft.customer_name || null,
                phone: draft.customer_phone,
              },
            ],
      );
    } else {
      setContactMode("new");
      setContactId("");
      setNewName(draft.customer_name);
      setNewPhone(draft.customer_phone);
    }
    setAgreedMarketing(false);
    setAddress(draft.customer_address);
    setNote("");
    setItems(draft.items.length ? draft.items : [emptyItem()]);
    setDelivery(draft.delivery_charge);
    setDiscount(draft.discount);
    setCodTouched(false);
    setCurrency(draft.currency);
    setSource("manual");
    setPaymentMethod("cod");
    setPaymentStatus("unpaid");
    setCampaign(""); // [CUSTOM EDIT] Ad Attribution
    setSelected(null);
    setCreateOpen(true);
  }

  function resetForm() {
    setContactId("");
    setNewName("");
    setNewPhone("");
    setAgreedMarketing(false); // [CUSTOM EDIT] roadmap #6
    setAddress("");
    setNote("");
    setItems([emptyItem()]);
    setDelivery(0);
    setDiscount(0);
    setCod(0);
    setCodTouched(false);
    setCurrency(defaultCurrency);
    setSource("manual");
    setPaymentMethod("cod");
    setPaymentStatus("unpaid");
    setCampaign(""); // [CUSTOM EDIT] Ad Attribution
  }

  async function handleCreate() {
    if (!accountId || !user) return;
    const validItems = items.filter((i) => i.product_name.trim());
    if (validItems.length === 0) {
      toast.error(t("itemRequired"));
      return;
    }
    setSaving(true);
    const supabase = createClient();
    try {
      let finalContactId = contactId;
      let customerName = "";
      let customerPhone = "";
      if (contactMode === "new") {
        // [CUSTOM EDIT] Phone country code: store E.164.
        const normalizedPhone = normalizeWithCountry(newPhone, "60");
        if (!normalizedPhone) {
          toast.error(t("namePhoneRequired"));
          return;
        }
        const { data, error } = await supabase
          .from("contacts")
          .insert({
            user_id: user.id,
            account_id: accountId,
            name: newName.trim() || null,
            phone: normalizedPhone,
          })
          .select("id, name, phone")
          .single();
        if (error) throw error;
        finalContactId = data.id;
        customerName = data.name ?? "";
        customerPhone = data.phone;
        setContacts((prev) => [...prev, data as ContactOption]);
      } else {
        const contact = contacts.find((c) => c.id === contactId);
        if (!contact) {
          toast.error(t("namePhoneRequired"));
          return;
        }
        customerName = contact.name ?? "";
        customerPhone = contact.phone;
      }

      // [CUSTOM EDIT] Opt-in/Opt-out: only when staff ticked that
      // the customer agreed (ordering alone is NOT consent, and
      // WooCommerce-synced customers stay 'unknown'). Best-effort:
      // pre-merge DB has no column yet, order still saves.
      if (agreedMarketing && finalContactId) {
        const { data: current } = await supabase
          .from("contacts")
          .select("marketing_opt_in")
          .eq("id", finalContactId)
          .single();
        const status = normalizeOptInStatus(
          (current as { marketing_opt_in?: string | null } | null)
            ?.marketing_opt_in,
        );
        if (status !== "opted_in") {
          const result = await setContactOptIn(
            finalContactId,
            status,
            "opt_in",
            "order",
          );
          if (result === "pending") toast.warning(tOpt("toastPending"));
        }
      }

      const finalTotals = computeTotals(validItems, delivery, discount);
      // [CUSTOM EDIT] Ad Attribution: staff campaign tag wins;
      // otherwise the order inherits the contact's first touch
      // (website/Woo/comment-rule capture). Also fills the
      // contact's first touch when staff tagged a campaign and
      // none is stored yet. All best-effort pre-094.
      const orderAttribution =
        manualCampaignAttribution(campaign, "manual") ??
        contactAttribution[finalContactId] ??
        null;
      if (campaign.trim() && finalContactId && orderAttribution) {
        await supabase
          .from("contacts")
          .update({ attribution: orderAttribution })
          .eq("id", finalContactId)
          .eq("account_id", accountId)
          .is("attribution", null);
      }
      const orderFields = {
        account_id: accountId,
        contact_id: finalContactId,
        source,
        currency,
        subtotal: finalTotals.subtotal,
        delivery_charge: finalTotals.delivery_charge,
        discount: finalTotals.discount,
        total: finalTotals.total,
        cod_amount: roundMoney(Math.max(0, cod)),
        payment_method: paymentMethod,
        payment_status: paymentStatus,
        customer_name: customerName || null,
        customer_phone: customerPhone || null,
        customer_address: address.trim() || null,
        note: note.trim() || null,
        created_by: user.id,
      };
      let { data: order, error: orderError } = await supabase
        .from("orders")
        .insert(
          (orderAttribution
            ? { ...orderFields, attribution: orderAttribution }
            : orderFields) as Record<string, unknown>,
        )
        .select("*")
        .single();
      if (orderError && orderAttribution && isMissingAttribution(orderError)) {
        // Pre-094: retry without the attribution column.
        ({ data: order, error: orderError } = await supabase
          .from("orders")
          .insert(orderFields)
          .select("*")
          .single());
      }
      if (orderError || !order) throw orderError;

      // [CUSTOM EDIT] Product Catalog (roadmap #7): snapshot
      // name/price + optional catalog link.
      const itemRowsToInsert = validItems.map((i) => ({
        order_id: order.id,
        product_name: i.product_name.trim(),
        variant: i.variant.trim() || null,
        quantity: Math.max(1, Math.trunc(i.quantity) || 1),
        unit_price: roundMoney(Math.max(0, i.unit_price)),
        line_total: lineTotal(i),
        product_id: i.product_id ?? null,
      }));
      let { error: itemsError } = await supabase
        .from("order_items")
        .insert(itemRowsToInsert);
      if (itemsError && isMissingProductColumn(itemsError)) {
        // Pre-merge (080 pending): retry without the link column.
        setCatalogPending(true);
        ({ error: itemsError } = await supabase.from("order_items").insert(
          itemRowsToInsert.map((row) => {
            const rest: Record<string, unknown> = { ...row };
            delete rest.product_id;
            return rest;
          }),
        ));
      }
      if (itemsError) {
        // Roll back the header so no item-less order is left behind.
        await supabase.from("orders").delete().eq("id", order.id);
        throw itemsError;
      }
      // [CUSTOM EDIT] Payment Status: an order created as "paid"
      // gets its opening ledger entry so the ledger stays truth.
      if (
        paymentStatus === "paid" &&
        !paymentPending &&
        finalTotals.total > 0
      ) {
        const { error: payError } = await supabase
          .from("order_payments")
          .insert({
            account_id: accountId,
            order_id: order.id,
            kind: "payment",
            amount: finalTotals.total,
            method: paymentMethod,
            source: "manual",
            paid_at: new Date().toISOString(),
            created_by: user.id,
          });
        if (payError) {
          if (isMissingPaymentsTable(payError)) setPaymentPending(true);
          else toast.error(tp("saveFailed"));
        } else {
          await supabase
            .from("orders")
            .update({
              amount_paid: finalTotals.total,
              paid_at: new Date().toISOString(),
            })
            .eq("id", order.id);
        }
      }
      // [CUSTOM EDIT] PWA push: notify teammates (server verifies
      // the order; fire-and-forget, never blocks creation).
      void fetch("/api/push/notify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ event: "order", orderId: order.id }),
      }).catch(() => null);
      toast.success(t("created", { number: order.order_number }));
      setCreateOpen(false);
      resetForm();
      await load();
    } catch (error) {
      if (isMissingOrdersTable(error)) setPendingMigration(true);
      else toast.error(t("createFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function updateOrder(order: Order, patch: Partial<Order>) {
    const supabase = createClient();
    const { error } = await supabase
      .from("orders")
      .update(patch)
      .eq("id", order.id);
    if (error) {
      // [CUSTOM EDIT] Courier Tracking: migration 077 not applied
      // yet — retry without courier fields so status/payment saves
      // still work; a courier-only save shows the pending note.
      if (isMissingCourierColumn(error)) {
        setCourierPending(true);
        const rest: Partial<Order> = { ...patch };
        delete rest.courier_name;
        delete rest.tracking_number;
        delete rest.tracking_url;
        delete rest.shipped_at;
        delete rest.delivered_at;
        if (Object.keys(rest).length === 0) {
          toast.error(tc("pendingNote"));
          return false;
        }
        toast.error(tc("pendingNote"));
        return updateOrder(order, rest);
      }
      toast.error(t("updateFailed"));
      return false;
    }
    setOrders((prev) =>
      prev.map((o) => (o.id === order.id ? { ...o, ...patch } : o)),
    );
    setSelected((prev) =>
      prev && prev.id === order.id ? { ...prev, ...patch } : prev,
    );
    return true;
  }

  // [CUSTOM EDIT] Courier Tracking (roadmap #3) helpers.
  async function copyText(text: string, successMsg: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(successMsg);
    } catch {
      toast.error(tc("copyFailed"));
    }
  }

  function onPresetChange(presetId: string) {
    if (presetId === "custom") return; // keep free-text name as typed
    const preset = COURIER_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setCourierName(preset.name);
    const auto = buildTrackingUrl(preset.name, trackingNumber);
    if (auto) setTrackingUrl(auto);
  }

  function onTrackingNumberChange(value: string) {
    const previousAuto = buildTrackingUrl(courierName, trackingNumber);
    setTrackingNumber(value);
    const auto = buildTrackingUrl(courierName, value);
    // Refresh the auto-built URL, but never overwrite a manual edit.
    if (auto && (!trackingUrl || trackingUrl === previousAuto)) {
      setTrackingUrl(auto);
    }
  }

  async function saveCourier(order: Order) {
    const ok = await updateOrder(order, {
      courier_name: courierName.trim() || null,
      tracking_number: trackingNumber.trim() || null,
      tracking_url: trackingUrl.trim() || null,
    });
    if (ok) toast.success(tc("saved"));
  }


  // [CUSTOM EDIT] Payment Status (roadmap #4) helpers. The ledger
  // (order_payments) is the truth; orders.amount_paid / paid_at /
  // payment_status are refreshed from it after every change.
  async function refreshPaymentCache(order: Order, entries: OrderPayment[]) {
    // Empty ledger after a delete means nothing collected — do not
    // fall back to the stale stored status (legacy fallback in the
    // logic helpers is only for orders that never had entries).
    const patch: Partial<Order> =
      entries.length === 0
        ? { amount_paid: 0, paid_at: null, payment_status: "unpaid" }
        : {
            amount_paid: effectivePaid(order, entries),
            paid_at: derivePaidAt(order, entries),
            payment_status: derivePaymentStatus(order, entries),
          };
    const supabase = createClient();
    const { error } = await supabase
      .from("orders")
      .update(patch)
      .eq("id", order.id);
    if (error) {
      toast.error(tp("saveFailed"));
      return;
    }
    setOrders((prev) =>
      prev.map((o) => (o.id === order.id ? { ...o, ...patch } : o)),
    );
    setSelected((prev) =>
      prev && prev.id === order.id ? { ...prev, ...patch } : prev,
    );
  }

  async function recordPayment(
    order: Order,
    input: {
      kind: PaymentKind;
      amount: number;
      method: PaymentMethod;
      reference: string;
      note: string;
      paidAt: string;
      source: OrderPayment["source"];
    },
  ): Promise<boolean> {
    if (!accountId || paymentPending) {
      toast.error(tp("pendingNote"));
      return false;
    }
    const entries = entriesByOrder.get(order.id) ?? [];
    const check = validatePayment({
      total: order.total,
      currentNet: effectivePaid(order, entries),
      kind: input.kind,
      amount: input.amount,
    });
    if (!check.ok) {
      toast.error(
        check.error === "overpay"
          ? tp("overpay")
          : check.error === "refund_exceeds_paid"
            ? tp("refundExceeds")
            : tp("amountRequired"),
      );
      return false;
    }
    setPaySaving(true);
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from("order_payments")
        .insert({
          account_id: accountId,
          order_id: order.id,
          kind: input.kind,
          amount: check.amount,
          method: input.method,
          reference: input.reference.trim() || null,
          note: input.note.trim() || null,
          source: input.source,
          paid_at: input.paidAt,
          created_by: user?.id ?? null,
        })
        .select("*")
        .single();
      if (error) throw error;
      const created = coercePayment(data as Record<string, unknown>);
      const nextEntries = [...entries, created];
      setPayments((prev) => [created, ...prev]);
      await refreshPaymentCache(order, nextEntries);
      return true;
    } catch (error) {
      if (isMissingPaymentsTable(error)) setPaymentPending(true);
      toast.error(tp("saveFailed"));
      return false;
    } finally {
      setPaySaving(false);
    }
  }

  async function handleRecordForm(order: Order) {
    const ok = await recordPayment(order, {
      kind: payKind,
      amount: payAmount,
      method: payMethod,
      reference: payReference,
      note: payNote,
      // Noon local time: the picked calendar day never shifts.
      paidAt: new Date(`${payDate || todayInput()}T12:00:00`).toISOString(),
      source: "manual",
    });
    if (ok) {
      toast.success(tp("saved"));
      setPayReference("");
      setPayNote("");
      const entries = [
        ...(entriesByOrder.get(order.id) ?? []),
        {
          kind: payKind,
          amount: roundMoney(payAmount),
        } as OrderPayment,
      ];
      setPayAmount(amountDue(order.total, effectivePaid(order, entries)));
    }
  }

  /** One-tap: courier/customer handed over the COD cash. */
  async function collectCod(order: Order) {
    const amount = codCollectAmount(order, entriesByOrder.get(order.id) ?? []);
    if (amount <= 0) return;
    const ok = await recordPayment(order, {
      kind: "payment",
      amount,
      method: "cod",
      reference: "",
      note: "",
      paidAt: new Date().toISOString(),
      source: "cod_collection",
    });
    if (ok) toast.success(tp("codCollected"));
  }

  async function deletePayment(order: Order, entry: OrderPayment) {
    const supabase = createClient();
    const { error } = await supabase
      .from("order_payments")
      .delete()
      .eq("id", entry.id);
    if (error) {
      toast.error(tp("saveFailed"));
      return;
    }
    setPayments((prev) => prev.filter((e) => e.id !== entry.id));
    await refreshPaymentCache(
      order,
      (entriesByOrder.get(order.id) ?? []).filter((e) => e.id !== entry.id),
    );
  }

  // [CUSTOM EDIT] Product Catalog (roadmap #7): after a status
  // save, apply the stock rule (confirm = decrement, cancel/
  // return = restore; idempotent via flags + ledger). A stock
  // failure never undoes the status — re-saving retries safely.
  async function applyStock(order: Order, to: OrderStatus) {
    try {
      const handled = await applyOrderStockForStatus(
        createClient(),
        order.id,
        to,
        order,
      );
      if (!handled) {
        setCatalogPending(true);
        return;
      }
      const now = new Date().toISOString();
      const patch: Partial<Order> =
        to === "cancelled" || to === "returned"
          ? order.stock_decremented_at && !order.stock_restored_at
            ? { stock_restored_at: now }
            : {}
          : !order.stock_decremented_at &&
              (to === "confirmed" || to === "shipped" || to === "delivered")
            ? { stock_decremented_at: now }
            : {};
      if (Object.keys(patch).length) {
        setOrders((prev) =>
          prev.map((o) => (o.id === order.id ? { ...o, ...patch } : o)),
        );
        setSelected((prev) =>
          prev && prev.id === order.id ? { ...prev, ...patch } : prev,
        );
      }
    } catch {
      toast.error(tProd("stockFailed"));
    }
  }

  async function changeStatus(order: Order, to: OrderStatus) {
    if (!canTransition(order.status, to)) return;
    if (needsConfirm(to)) {
      setConfirmStatus(to);
      return;
    }
    // [CUSTOM EDIT] Courier Tracking: stamp shipped/delivered times.
    const patch: Partial<Order> = { status: to };
    if (to === "shipped" && !order.shipped_at) {
      patch.shipped_at = new Date().toISOString();
    }
    if (to === "delivered" && !order.delivered_at) {
      patch.delivered_at = new Date().toISOString();
    }
    if (await updateOrder(order, patch)) {
      await applyStock(order, to); // [CUSTOM EDIT] roadmap #7
      toast.success(t("statusUpdated", { status: t(`status.${to}`) }));
    }
  }

  const itemRows = (
    rows: OrderItemInput[],
    setRows: (rows: OrderItemInput[]) => void,
    rowCurrency: string,
  ) => (
    <div className="space-y-2">
      {rows.map((item, idx) => (
        <div key={idx} className="flex flex-wrap items-end gap-2">
          <div className="min-w-36 flex-1">
            <Label className="text-xs">{t("productName")}</Label>
            <Input
              value={item.product_name}
              onChange={(e) =>
                // [CUSTOM EDIT] roadmap #7: renaming unlinks the
                // catalog product (stock must follow the real item).
                setRows(rows.map((r, i) => (i === idx ? { ...r, product_name: e.target.value, product_id: null } : r)))
              }
            />
          </div>
          <div className="w-28">
            <Label className="text-xs">{t("variant")}</Label>
            <Input
              value={item.variant}
              onChange={(e) =>
                setRows(rows.map((r, i) => (i === idx ? { ...r, variant: e.target.value } : r)))
              }
            />
          </div>
          <div className="w-20">
            <Label className="text-xs">{t("qty")}</Label>
            <Input
              type="number"
              min={1}
              value={item.quantity}
              onChange={(e) =>
                setRows(rows.map((r, i) => (i === idx ? { ...r, quantity: Number(e.target.value) || 0 } : r)))
              }
            />
          </div>
          <div className="w-28">
            <Label className="text-xs">{t("unitPrice")}</Label>
            <Input
              type="number"
              min={0}
              step="0.01"
              value={item.unit_price}
              onChange={(e) =>
                setRows(rows.map((r, i) => (i === idx ? { ...r, unit_price: Number(e.target.value) || 0 } : r)))
              }
            />
          </div>
          <div className="w-28 pb-2 text-right text-sm font-medium">
            {formatCurrency(lineTotal(item), rowCurrency)}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t("removeItem")}
            disabled={rows.length === 1}
            onClick={() => setRows(rows.filter((_, i) => i !== idx))}
          >
            <Trash2 className="size-4" />
          </Button>
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setRows([...rows, emptyItem()])}
      >
        <Plus className="size-4" /> {t("addItem")}
      </Button>
    </div>
  );

  if (pendingMigration) {
    return (
      <div className="mx-auto max-w-lg py-16 text-center">
        <Package className="mx-auto mb-4 size-10 text-muted-foreground" />
        <h1 className="text-xl font-semibold">{t("pendingMigrationTitle")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {t("pendingMigrationBody")}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold">
            <ShoppingBag className="size-6 text-primary" /> {t("title")}
          </h1>
          <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        {canEdit && (
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="size-4" /> {t("newOrder")}
          </Button>
        )}
      </div>

      {/* [CUSTOM EDIT] Payment Status: summary cards, per currency */}
      {paymentSummary.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          {paymentSummary.map((row) => (
            <div key={row.currency} className="rounded-lg border p-3">
              <p className="mb-2 flex items-center gap-2 text-sm font-medium">
                <Wallet className="size-4 text-primary" /> {row.currency}
              </p>
              <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                <div>
                  <p className="text-xs text-muted-foreground">{tp("summaryToday")}</p>
                  <p className="font-semibold">{formatCurrency(row.collectedToday, row.currency)}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">{tp("summaryMonth")}</p>
                  <p className="font-semibold">{formatCurrency(row.collectedThisMonth, row.currency)}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">{tp("summaryOutstanding")}</p>
                  <p className="font-semibold">{formatCurrency(row.outstanding, row.currency)}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">{tp("summaryCodInTransit")}</p>
                  <p className="font-semibold">{formatCurrency(row.codInTransit, row.currency)}</p>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1 sm:max-w-sm">
          <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
          <Input
            className="pl-9"
            placeholder={t("searchPlaceholder")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Button
          size="sm"
          variant={statusFilter === "all" ? "default" : "outline"}
          onClick={() => setStatusFilter("all")}
        >
          {t("all")} ({loading && orders.length === 0 ? "…" : orders.length})
        </Button>
        {ORDER_STATUSES.map((s) => (
          <Button
            key={s}
            size="sm"
            variant={statusFilter === s ? "default" : "outline"}
            onClick={() => setStatusFilter(s)}
          >
            {t(`status.${s}`)} ({loading && orders.length === 0 ? "…" : (counts.get(s) ?? 0)})
          </Button>
        ))}
        {/* [CUSTOM EDIT] Courier Tracking: in-transit filter chip */}
        <Button
          size="sm"
          variant={statusFilter === "in-transit" ? "default" : "outline"}
          onClick={() => setStatusFilter("in-transit")}
        >
          <Truck className="size-4" /> {tc("inTransit")} ({loading && orders.length === 0 ? "…" : inTransitCount})
        </Button>
      </div>

      {/* [CUSTOM EDIT] Payment Status filter chips + totals bar */}
      <div className="flex flex-wrap items-center gap-2">
        <Wallet className="size-4 text-muted-foreground" />
        {PAYMENT_FILTERS.map((f) => (
          <Button
            key={f}
            size="sm"
            variant={paymentFilter === f ? "default" : "outline"}
            onClick={() => setPaymentFilter(f)}
          >
            {f === "all"
              ? t("all")
              : f === "cod"
                ? tp("filterCod")
                : f === "unpaid"
                  ? tp("filterUnpaid")
                  : tp("filterPartial")}{" "}
            ({loading && orders.length === 0 ? "…" : (paymentCounts.get(f) ?? 0)})
          </Button>
        ))}
      </div>
      {visibleTotals.length > 0 && (
        <div className="flex flex-wrap gap-x-6 gap-y-1 rounded-lg bg-muted/50 px-3 py-2 text-sm">
          {visibleTotals.map((row) => (
            <span key={row.currency} className="flex flex-wrap gap-x-4">
              <span className="font-medium">{row.currency}</span>
              <span>{tp("totalsSales")}: {formatCurrency(row.sales, row.currency)}</span>
              <span>{tp("totalsCollected")}: {formatCurrency(row.collected, row.currency)}</span>
              <span>{tp("totalsOutstanding")}: {formatCurrency(row.outstanding, row.currency)}</span>
            </span>
          ))}
        </div>
      )}

      {loading ? (
        <div className="space-y-2 py-4" aria-busy="true" aria-label={t("loading")}>
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-12 animate-pulse rounded-lg bg-muted" />
          ))}
        </div>
      ) : visible.length === 0 ? (
        <div className="rounded-lg border border-dashed py-16 text-center">
          <Package className="mx-auto mb-3 size-10 text-muted-foreground" />
          <p className="font-medium">{t("empty")}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t("emptyHint")}</p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("colOrder")}</TableHead>
                <TableHead>{t("colCustomer")}</TableHead>
                <TableHead>{t("colItems")}</TableHead>
                <TableHead className="text-right">{t("colTotal")}</TableHead>
                <TableHead className="text-right">{t("colCod")}</TableHead>
                <TableHead>{t("colPayment")}</TableHead>
                <TableHead>{t("colStatus")}</TableHead>
                <TableHead>{t("colDate")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((order) => (
                <TableRow
                  key={order.id}
                  // [CUSTOM EDIT] Courier Tracking: overdue highlight
                  className={
                    isOverdue(order)
                      ? "cursor-pointer bg-red-500/5 hover:bg-red-500/10"
                      : "cursor-pointer"
                  }
                  onClick={() => setSelected(order)}
                >
                  <TableCell className="font-medium">
                    <div>{order.order_number}</div>
                    {/* [CUSTOM EDIT] WooCommerce Sync (roadmap #2): source badge */}
                    {order.source !== "manual" && (
                      <Badge variant="outline" className="mt-1">
                        {t(`source.${order.source}`)}
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    <div>{order.customer_name || "—"}</div>
                    <div className="text-xs text-muted-foreground">
                      {order.customer_phone}
                    </div>
                    {/* [CUSTOM EDIT] Courier Tracking: tracking under customer */}
                    {order.tracking_number && (
                      <div className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                        <Truck className="size-3" />
                        {order.courier_name ? `${order.courier_name} · ` : ""}
                        {order.tracking_number}
                      </div>
                    )}
                  </TableCell>
                  <TableCell>
                    {t("itemsCount", {
                      count: (order.items ?? []).reduce((n, i) => n + i.quantity, 0),
                    })}
                  </TableCell>
                  <TableCell className="text-right font-medium">
                    {formatCurrency(order.total, order.currency)}
                  </TableCell>
                  <TableCell className="text-right">
                    {formatCurrency(order.cod_amount, order.currency)}
                  </TableCell>
                  {/* [CUSTOM EDIT] Payment Status badge + paid/due */}
                  <TableCell>
                    {(() => {
                      const entries = entriesByOrder.get(order.id) ?? [];
                      const badge = paymentBadge(order, entries);
                      const paid = effectivePaid(order, entries);
                      const due = amountDue(order.total, paid);
                      return (
                        <div>
                          <Badge
                            variant="secondary"
                            className={PAYMENT_BADGE_CLASSES[badge]}
                          >
                            {badge === "cod_due"
                              ? tp("codDue")
                              : t(`paymentStatus.${badge}`)}
                          </Badge>
                          <div className="mt-0.5 text-xs text-muted-foreground">
                            {t(`paymentMethod.${order.payment_method}`)}
                            {paid > 0 &&
                              ` · ${tp("amountPaid")} ${formatCurrency(paid, order.currency)}`}
                            {due > 0 &&
                              badge !== "unpaid" &&
                              ` · ${tp("amountDue")} ${formatCurrency(due, order.currency)}`}
                          </div>
                        </div>
                      );
                    })()}
                  </TableCell>
                  <TableCell>
                    <Badge className={STATUS_CLASSES[order.status]} variant="secondary">
                      {t(`status.${order.status}`)}
                    </Badge>
                    {/* [CUSTOM EDIT] Courier Tracking: days-in-transit / overdue badge */}
                    {isInTransit(order) &&
                      daysInTransit(order.shipped_at) !== null && (
                        <Badge
                          variant="secondary"
                          className={
                            isOverdue(order)
                              ? "ml-1 bg-red-500/15 text-red-700 dark:text-red-400"
                              : "ml-1"
                          }
                        >
                          {isOverdue(order)
                            ? tc("overdue", {
                                count: daysInTransit(order.shipped_at) ?? 0,
                              })
                            : tc("daysInTransit", {
                                count: daysInTransit(order.shipped_at) ?? 0,
                              })}
                        </Badge>
                      )}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {new Date(order.created_at).toLocaleDateString(locale)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {/* Create order */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t("createTitle")}</DialogTitle>
            <DialogDescription>{t("createHint")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                variant={contactMode === "existing" ? "default" : "outline"}
                onClick={() => setContactMode("existing")}
              >
                {t("contactExisting")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant={contactMode === "new" ? "default" : "outline"}
                onClick={() => setContactMode("new")}
              >
                {t("contactNew")}
              </Button>
            </div>
            {contactMode === "existing" ? (
              <div>
                <Label>{t("selectContact")}</Label>
                <Select value={contactId} onValueChange={(v) => setContactId(v ?? "")}>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder={t("selectContact")} />
                  </SelectTrigger>
                  <SelectContent>
                    {contacts.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.name ? `${c.name} · ${c.phone}` : c.phone}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>{t("customerName")}</Label>
                  <Input value={newName} onChange={(e) => setNewName(e.target.value)} />
                </div>
                <div>
                  <Label>{t("customerPhone")}</Label>
                  <PhoneInput value={newPhone} onChange={setNewPhone} />
                </div>
              </div>
            )}
            <div>
              <Label>{t("address")}</Label>
              <Textarea value={address} onChange={(e) => setAddress(e.target.value)} rows={2} />
            </div>
            {/* [CUSTOM EDIT] Opt-in/Opt-out agreed checkbox (roadmap #6) */}
            <label className="flex items-start gap-2 text-sm">
              <Checkbox
                checked={agreedMarketing}
                onCheckedChange={(v) => setAgreedMarketing(v === true)}
                className="mt-0.5"
              />
              <span>
                {tOpt("agreedCheckbox")}
                <span className="block text-xs text-muted-foreground">
                  {tOpt("agreedHint")}
                </span>
              </span>
            </label>

            {/* [CUSTOM EDIT] Product Catalog picker (roadmap #7):
                pick a product to auto-fill name/price; manual
                free-text items below still work. Stock moves on
                confirm, not on create (order starts pending). */}
            {!catalogPending && catalog.length > 0 && (
              <div>
                <Label>{tProd("pickFromCatalog")}</Label>
                <Input
                  placeholder={tProd("searchCatalog")}
                  value={catalogSearch}
                  onChange={(e) => setCatalogSearch(e.target.value)}
                />
                {catalogSearch.trim() && (
                  <div className="mt-1 max-h-44 overflow-y-auto rounded-md border">
                    {catalog
                      .filter((prod) =>
                        [prod.name, prod.sku ?? "", prod.category ?? ""]
                          .join(" ")
                          .toLowerCase()
                          .includes(catalogSearch.trim().toLowerCase()),
                      )
                      .slice(0, 20)
                      .map((prod) => (
                        <button
                          key={prod.id}
                          type="button"
                          className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-muted"
                          onClick={() => {
                            const row: OrderItemInput = {
                              product_name: prod.name,
                              variant: prod.sku ?? "",
                              quantity: 1,
                              unit_price: prod.price,
                              product_id: prod.id,
                            };
                            setItems((prev) =>
                              prev.length === 1 && !prev[0].product_name.trim()
                                ? [row]
                                : [...prev, row],
                            );
                            if (prod.currency !== currency) {
                              setCurrency(prod.currency);
                            }
                            setCatalogSearch("");
                          }}
                        >
                          <span>
                            {prod.name}
                            {prod.sku ? ` · ${prod.sku}` : ""}
                          </span>
                          <span className="text-muted-foreground">
                            {formatCurrency(prod.price, prod.currency)} ·{" "}
                            {tProd("stockLeft", { count: prod.stock_quantity })}
                          </span>
                        </button>
                      ))}
                  </div>
                )}
                <p className="mt-1 text-xs text-muted-foreground">
                  {tProd("pickerHint")}
                </p>
              </div>
            )}
            {catalogPending && (
              <p className="text-xs text-muted-foreground">
                {tProd("catalogPending")}
              </p>
            )}

            {itemRows(items, setItems, currency)}

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div>
                <Label>{t("currency")}</Label>
                <Select value={currency} onValueChange={(v) => setCurrency(v ?? defaultCurrency)}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {CURRENCIES.map((c) => (
                      <SelectItem key={c.code} value={c.code}>
                        {c.code} ({c.symbol})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>{t("deliveryCharge")}</Label>
                <Input type="number" min={0} step="0.01" value={delivery}
                  onChange={(e) => setDelivery(Number(e.target.value) || 0)} />
              </div>
              <div>
                <Label>{t("discount")}</Label>
                <Input type="number" min={0} step="0.01" value={discount}
                  onChange={(e) => setDiscount(Number(e.target.value) || 0)} />
              </div>
              <div>
                <Label>{t("codAmount")}</Label>
                <Input type="number" min={0} step="0.01" value={cod}
                  onChange={(e) => { setCodTouched(true); setCod(Number(e.target.value) || 0); }} />
              </div>
              <div>
                <Label>{t("sourceLabel")}</Label>
                <Select value={source} onValueChange={(v) => setSource(v ?? "manual")}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {ORDER_SOURCES.map((s) => (
                      <SelectItem key={s} value={s}>{t(`source.${s}`)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>{t("paymentMethodLabel")}</Label>
                <Select value={paymentMethod} onValueChange={(v) => v && setPaymentMethod(v as PaymentMethod)}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {PAYMENT_METHODS.map((m) => (
                      <SelectItem key={m} value={m}>{t(`paymentMethod.${m}`)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>{t("paymentStatusLabel")}</Label>
                <Select value={paymentStatus} onValueChange={(v) => v && setPaymentStatus(v as PaymentStatus)}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {PAYMENT_STATUSES.map((s) => (
                      <SelectItem key={s} value={s}>{t(`paymentStatus.${s}`)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div>
              <Label>{t("note")}</Label>
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
            </div>
            {/* [CUSTOM EDIT] Ad Attribution optional campaign */}
            <div>
              <Label>{tAttr("campaignOptional")}</Label>
              <Input
                value={campaign}
                onChange={(e) => setCampaign(e.target.value)}
                placeholder={tAttr("campaignPlaceholder")}
              />
              <p className="mt-1 text-xs text-muted-foreground">
                {tAttr("orderCampaignHint")}
              </p>
            </div>
            <div className="space-y-1 rounded-lg bg-muted/50 p-3 text-sm">
              <div className="flex justify-between"><span>{t("subtotal")}</span><span>{formatCurrency(totals.subtotal, currency)}</span></div>
              <div className="flex justify-between"><span>{t("deliveryCharge")}</span><span>{formatCurrency(totals.delivery_charge, currency)}</span></div>
              <div className="flex justify-between"><span>{t("discount")}</span><span>-{formatCurrency(totals.discount, currency)}</span></div>
              <div className="flex justify-between font-semibold"><span>{t("totalLabel")}</span><span>{formatCurrency(totals.total, currency)}</span></div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>{t("cancel")}</Button>
            <Button onClick={() => void handleCreate()} disabled={saving}>
              {saving && <Loader2 className="size-4 animate-spin" />}
              {t("create")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Detail / edit */}
      <Sheet open={!!selected} onOpenChange={(open) => !open && setSelected(null)}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-lg">
          {selected && (
            <>
              <SheetHeader>
                <SheetTitle>{selected.order_number}</SheetTitle>
                <SheetDescription>
                  {selected.customer_name} · {selected.customer_phone} ·{" "}
                  {t(`source.${selected.source}`)}
                </SheetDescription>
              </SheetHeader>
              <div className="space-y-4 px-4 pb-6">
                <div className="flex flex-wrap items-center gap-2">
                  {/* [CUSTOM EDIT] Customer History: order again (roadmap #8) */}
                  {canEdit && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => prefillRepeat(selected)}
                    >
                      <Repeat className="size-3.5" />
                      {tHist("orderAgain")}
                    </Button>
                  )}
                  <Badge className={STATUS_CLASSES[selected.status]} variant="secondary">
                    {t(`status.${selected.status}`)}
                  </Badge>
                  {/* [CUSTOM EDIT] Ad Attribution campaign badge */}
                  {parseAttributionInput(selected.attribution)
                    ?.utm_campaign && (
                    <Badge variant="outline">
                      {tAttr("campaign")}:{" "}
                      {
                        parseAttributionInput(selected.attribution)
                          ?.utm_campaign
                      }
                    </Badge>
                  )}
                  {canEdit &&
                    nextStatuses(selected.status).map((s) => (
                      <Button
                        key={s}
                        size="sm"
                        variant={needsConfirm(s) ? "destructive" : "outline"}
                        onClick={() => void changeStatus(selected, s)}
                      >
                        {t(`status.${s}`)}
                      </Button>
                    ))}
                </div>

                {/* [CUSTOM EDIT] Call Centre Lite: click-to-call,
                    "Call to confirm" quick-log (confirmed outcome
                    moves pending -> confirmed only when staff tick
                    the dialog checkbox + Save; no-answer keeps the
                    order pending and schedules a callback), and
                    this order's call history. */}
                <div className="space-y-3 rounded-lg border p-3">
                  <p className="text-sm font-medium">{tCalls("historyTitle")}</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <CallButtons phone={selected.customer_phone} />
                    <QuickLogButton
                      contactId={selected.contact_id}
                      orderId={selected.id}
                      phone={selected.customer_phone}
                      contactName={selected.customer_name}
                      orderStatus={selected.status}
                      triggerLabel={
                        selected.status === "pending"
                          ? "callToConfirm"
                          : "logCall"
                      }
                      onConfirmOrder={() => changeStatus(selected, "confirmed")}
                      onLogged={() => setCallRefresh((n) => n + 1)}
                    />
                  </div>
                  <CallHistory orderId={selected.id} refreshKey={callRefresh} />
                </div>

                <div className="space-y-2">
                  {(selected.items ?? []).map((i) => (
                    <div key={i.id} className="flex justify-between text-sm">
                      <span>
                        {i.product_name}
                        {i.variant ? ` (${i.variant})` : ""} × {i.quantity}
                      </span>
                      <span>{formatCurrency(i.line_total, selected.currency)}</span>
                    </div>
                  ))}
                </div>
                <div className="space-y-1 rounded-lg bg-muted/50 p-3 text-sm">
                  <div className="flex justify-between"><span>{t("subtotal")}</span><span>{formatCurrency(selected.subtotal, selected.currency)}</span></div>
                  <div className="flex justify-between"><span>{t("deliveryCharge")}</span><span>{formatCurrency(selected.delivery_charge, selected.currency)}</span></div>
                  <div className="flex justify-between"><span>{t("discount")}</span><span>-{formatCurrency(selected.discount, selected.currency)}</span></div>
                  <div className="flex justify-between font-semibold"><span>{t("totalLabel")}</span><span>{formatCurrency(selected.total, selected.currency)}</span></div>
                  <div className="flex justify-between"><span>{t("codAmount")}</span><span>{formatCurrency(selected.cod_amount, selected.currency)}</span></div>
                </div>

                {/* [CUSTOM EDIT] Payment Status (roadmap #4) section:
                    ledger is truth; status is derived, not picked. */}
                {(() => {
                  const entries = [...(entriesByOrder.get(selected.id) ?? [])].sort(
                    (a, b) => b.paid_at.localeCompare(a.paid_at),
                  );
                  const paid = effectivePaid(selected, entries);
                  const due = amountDue(selected.total, paid);
                  const badge = paymentBadge(selected, entries);
                  const codAmount = codCollectAmount(selected, entries);
                  return (
                    <div className="space-y-3 rounded-lg border p-3">
                      <p className="flex items-center gap-2 text-sm font-medium">
                        <Wallet className="size-4 text-primary" /> {tp("title")}
                        <Badge
                          variant="secondary"
                          className={PAYMENT_BADGE_CLASSES[badge]}
                        >
                          {badge === "cod_due"
                            ? tp("codDue")
                            : t(`paymentStatus.${badge}`)}
                        </Badge>
                      </p>
                      {paymentPending && (
                        <p className="rounded-md bg-amber-500/10 px-2 py-1.5 text-xs text-amber-700 dark:text-amber-400">
                          {tp("pendingNote")}
                        </p>
                      )}
                      <div className="grid grid-cols-3 gap-2 text-sm">
                        <div>
                          <p className="text-xs text-muted-foreground">{t("totalLabel")}</p>
                          <p className="font-semibold">{formatCurrency(selected.total, selected.currency)}</p>
                        </div>
                        <div>
                          <p className="text-xs text-muted-foreground">{tp("amountPaid")}</p>
                          <p className="font-semibold">{formatCurrency(paid, selected.currency)}</p>
                        </div>
                        <div>
                          <p className="text-xs text-muted-foreground">{tp("amountDue")}</p>
                          <p className="font-semibold">{formatCurrency(due, selected.currency)}</p>
                        </div>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {t("paymentMethodLabel")}: {t(`paymentMethod.${selected.payment_method}`)}
                        {selected.paid_at &&
                          ` · ${t("paymentStatus.paid")}: ${new Date(selected.paid_at).toLocaleDateString(locale)}`}
                      </p>
                      {canEdit && !paymentPending && codAmount > 0 && (
                        <Button
                          size="sm"
                          className="w-full"
                          disabled={paySaving}
                          onClick={() => void collectCod(selected)}
                        >
                          <Wallet className="size-4" />
                          {tp("collectCod", {
                            amount: formatCurrency(codAmount, selected.currency),
                          })}
                        </Button>
                      )}
                      {canEdit && !paymentPending && (
                        <div className="space-y-2">
                          <p className="text-sm font-medium">{tp("recordPayment")}</p>
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <Label className="text-xs">{tp("kindPayment")}</Label>
                              <Select
                                value={payKind}
                                onValueChange={(v) => v && setPayKind(v as PaymentKind)}
                              >
                                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="payment">{tp("kindPayment")}</SelectItem>
                                  <SelectItem value="refund">{tp("kindRefund")}</SelectItem>
                                </SelectContent>
                              </Select>
                            </div>
                            <div>
                              <Label className="text-xs">{tp("amount")}</Label>
                              <Input
                                type="number"
                                min={0}
                                step="0.01"
                                value={payAmount}
                                onChange={(e) => setPayAmount(Number(e.target.value) || 0)}
                              />
                            </div>
                            <div>
                              <Label className="text-xs">{tp("method")}</Label>
                              <Select
                                value={payMethod}
                                onValueChange={(v) => v && setPayMethod(v as PaymentMethod)}
                              >
                                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                                <SelectContent>
                                  {PAYMENT_METHODS.map((m) => (
                                    <SelectItem key={m} value={m}>
                                      {t(`paymentMethod.${m}`)}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </div>
                            <div>
                              <Label className="text-xs">{tp("date")}</Label>
                              <Input
                                type="date"
                                value={payDate}
                                onChange={(e) => setPayDate(e.target.value)}
                              />
                            </div>
                          </div>
                          <div>
                            <Label className="text-xs">{tp("reference")}</Label>
                            <Input
                              value={payReference}
                              placeholder={tp("referencePlaceholder")}
                              onChange={(e) => setPayReference(e.target.value)}
                            />
                          </div>
                          <div>
                            <Label className="text-xs">{tp("note")}</Label>
                            <Input
                              value={payNote}
                              onChange={(e) => setPayNote(e.target.value)}
                            />
                          </div>
                          <Button
                            size="sm"
                            disabled={paySaving}
                            onClick={() => void handleRecordForm(selected)}
                          >
                            {paySaving && <Loader2 className="size-4 animate-spin" />}
                            {tp("save")}
                          </Button>
                        </div>
                      )}
                      <div className="space-y-1.5">
                        <p className="text-sm font-medium">{tp("history")}</p>
                        {entries.length === 0 ? (
                          <p className="text-xs text-muted-foreground">{tp("noHistory")}</p>
                        ) : (
                          entries.map((entry) => (
                            <div
                              key={entry.id}
                              className="flex items-start justify-between gap-2 rounded-md bg-muted/50 px-2 py-1.5 text-sm"
                            >
                              <div>
                                <span
                                  className={
                                    entry.kind === "refund"
                                      ? "font-medium text-orange-700 dark:text-orange-400"
                                      : "font-medium text-emerald-700 dark:text-emerald-400"
                                  }
                                >
                                  {entry.kind === "refund" ? "-" : "+"}
                                  {formatCurrency(entry.amount, selected.currency)}
                                </span>{" "}
                                <span className="text-muted-foreground">
                                  {entry.kind === "refund" ? tp("kindRefund") : tp("kindPayment")}
                                  {" · "}
                                  {t(`paymentMethod.${entry.method}`)}
                                  {" · "}
                                  {entry.source === "cod_collection"
                                    ? tp("sourceCod")
                                    : entry.source === "woocommerce"
                                      ? tp("sourceWoo")
                                      : tp("sourceManual")}
                                </span>
                                <div className="text-xs text-muted-foreground">
                                  {new Date(entry.paid_at).toLocaleDateString(locale)}
                                  {entry.reference && ` · ${entry.reference}`}
                                  {entry.note && ` · ${entry.note}`}
                                </div>
                              </div>
                              {canEdit && !paymentPending && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-sm"
                                  aria-label={tp("deleteEntry")}
                                  onClick={() => void deletePayment(selected, entry)}
                                >
                                  <Trash2 className="size-4" />
                                </Button>
                              )}
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  );
                })()}
                {/* [CUSTOM EDIT] Courier Tracking (roadmap #3) section */}
                <div className="space-y-3 rounded-lg border p-3">
                  <p className="flex items-center gap-2 text-sm font-medium">
                    <Truck className="size-4 text-primary" /> {tc("title")}
                  </p>
                  {courierPending && (
                    <p className="rounded-md bg-amber-500/10 px-2 py-1.5 text-xs text-amber-700 dark:text-amber-400">
                      {tc("pendingNote")}
                    </p>
                  )}
                  <div>
                    <Label>{tc("selectCourier")}</Label>
                    <Select
                      value={findPreset(courierName)?.id ?? "custom"}
                      disabled={!canEdit}
                      onValueChange={(v) => v && onPresetChange(v)}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder={tc("selectCourier")} />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="custom">{tc("otherCourier")}</SelectItem>
                        {(["MY", "BD"] as const).map((country) => (
                          <SelectGroup key={country}>
                            <SelectLabel>
                              {country === "MY" ? tc("malaysia") : tc("bangladesh")}
                            </SelectLabel>
                            {COURIER_PRESETS.filter((p) => p.country === country).map(
                              (p) => (
                                <SelectItem key={p.id} value={p.id}>
                                  {p.name}
                                </SelectItem>
                              ),
                            )}
                          </SelectGroup>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label>{tc("courier")}</Label>
                    <Input
                      value={courierName}
                      disabled={!canEdit}
                      placeholder={tc("customCourier")}
                      onChange={(e) => setCourierName(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label>{tc("trackingNumber")}</Label>
                    <Input
                      value={trackingNumber}
                      disabled={!canEdit}
                      onChange={(e) => onTrackingNumberChange(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label>{tc("trackingUrl")}</Label>
                    <Input
                      value={trackingUrl}
                      disabled={!canEdit}
                      placeholder="https://…"
                      onChange={(e) => setTrackingUrl(e.target.value)}
                    />
                    <p className="mt-1 text-xs text-muted-foreground">
                      {tc("trackingUrlHint")}
                    </p>
                  </div>
                  {(selected.shipped_at || selected.delivered_at) && (
                    <div className="space-y-0.5 text-xs text-muted-foreground">
                      {selected.shipped_at && (
                        <p>
                          {tc("shippedAt")}:{" "}
                          {new Date(selected.shipped_at).toLocaleString(locale)}
                        </p>
                      )}
                      {selected.delivered_at && (
                        <p>
                          {tc("deliveredAt")}:{" "}
                          {new Date(selected.delivered_at).toLocaleString(locale)}
                        </p>
                      )}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {canEdit && (
                      <Button size="sm" onClick={() => void saveCourier(selected)}>
                        {tc("save")}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!trackingUrl.trim()}
                      onClick={() =>
                        void copyText(trackingUrl.trim(), tc("linkCopied"))
                      }
                    >
                      <Copy className="size-4" /> {tc("copyLink")}
                    </Button>
                    {(trackingUrl.trim() ||
                      findPreset(courierName)?.trackingPage) && (
                      <a
                        href={
                          trackingUrl.trim() ||
                          findPreset(courierName)?.trackingPage ||
                          "#"
                        }
                        target="_blank"
                        rel="noopener noreferrer"
                        className={buttonVariants({ size: "sm", variant: "outline" })}
                      >
                        <ExternalLink className="size-4" /> {tc("openTracking")}
                      </a>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        void copyText(
                          trackingMessage({
                            orderNumber: selected.order_number,
                            courier: courierName,
                            trackingNumber,
                            trackingUrl,
                            customerName: selected.customer_name,
                          }),
                          tc("messageCopied"),
                        )
                      }
                    >
                      <MessageSquareText className="size-4" /> {tc("copyMessage")}
                    </Button>
                  </div>
                </div>

                <div>
                  <Label>{t("address")}</Label>
                  <Textarea
                    defaultValue={selected.customer_address ?? ""}
                    disabled={!canEdit}
                    rows={2}
                    onBlur={(e) =>
                      void updateOrder(selected, { customer_address: e.target.value.trim() || null })
                    }
                  />
                </div>
                <div>
                  <Label>{t("note")}</Label>
                  <Textarea
                    defaultValue={selected.note ?? ""}
                    disabled={!canEdit}
                    rows={2}
                    onBlur={(e) =>
                      void updateOrder(selected, { note: e.target.value.trim() || null })
                    }
                  />
                </div>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>

      {/* Confirm cancel/return */}
      <Dialog open={!!confirmStatus} onOpenChange={(open) => !open && setConfirmStatus(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("confirmStatusTitle")}</DialogTitle>
            <DialogDescription>
              {confirmStatus
                ? t("confirmStatusBody", { status: t(`status.${confirmStatus}`) })
                : ""}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmStatus(null)}>{t("cancel")}</Button>
            <Button
              variant="destructive"
              onClick={async () => {
                if (selected && confirmStatus) {
                  if (await updateOrder(selected, { status: confirmStatus })) {
                    await applyStock(selected, confirmStatus); // [CUSTOM EDIT] roadmap #7
                    toast.success(t("statusUpdated", { status: t(`status.${confirmStatus}`) }));
                  }
                }
                setConfirmStatus(null);
              }}
            >
              {t("confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
