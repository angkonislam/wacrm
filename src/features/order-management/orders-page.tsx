// [CUSTOM — Angkon's fork] Order Management page (roadmap #1).
// List + create + detail/edit for orders. Data: migration 075
// (orders/order_items). Until that migration applies (merge to
// main), the page shows a friendly pending state — PR previews
// share the live DB, so the tables genuinely don't exist there yet.
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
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
  Search,
  ShoppingBag,
  Trash2,
  Truck,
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
  const [courierName, setCourierName] = useState("");
  const [trackingNumber, setTrackingNumber] = useState("");
  const [trackingUrl, setTrackingUrl] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [selected, setSelected] = useState<Order | null>(null);
  const [confirmStatus, setConfirmStatus] = useState<OrderStatus | null>(null);
  const [saving, setSaving] = useState(false);

  // Create-form state
  const [contactMode, setContactMode] = useState<"existing" | "new">("existing");
  const [contactId, setContactId] = useState<string>("");
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");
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
    const [ordersRes, contactsRes] = await Promise.all([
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
    setContacts((contactsRes.data ?? []) as ContactOption[]);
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

  // [CUSTOM EDIT] Courier Tracking: load the courier form from the
  // order opened in the detail sheet.
  useEffect(() => {
    setCourierName(selected?.courier_name ?? "");
    setTrackingNumber(selected?.tracking_number ?? "");
    setTrackingUrl(selected?.tracking_url ?? "");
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

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      if (statusFilter === "in-transit") {
        if (!isInTransit(o)) return false;
      } else if (statusFilter !== "all" && o.status !== statusFilter) {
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
  }, [orders, search, statusFilter]);

  function resetForm() {
    setContactId("");
    setNewName("");
    setNewPhone("");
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
        if (!newPhone.trim()) {
          toast.error(t("namePhoneRequired"));
          return;
        }
        const { data, error } = await supabase
          .from("contacts")
          .insert({
            user_id: user.id,
            account_id: accountId,
            name: newName.trim() || null,
            phone: newPhone.trim(),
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

      const finalTotals = computeTotals(validItems, delivery, discount);
      const { data: order, error: orderError } = await supabase
        .from("orders")
        .insert({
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
        })
        .select("*")
        .single();
      if (orderError) throw orderError;

      const { error: itemsError } = await supabase.from("order_items").insert(
        validItems.map((i) => ({
          order_id: order.id,
          product_name: i.product_name.trim(),
          variant: i.variant.trim() || null,
          quantity: Math.max(1, Math.trunc(i.quantity) || 1),
          unit_price: roundMoney(Math.max(0, i.unit_price)),
          line_total: lineTotal(i),
        })),
      );
      if (itemsError) {
        // Roll back the header so no item-less order is left behind.
        await supabase.from("orders").delete().eq("id", order.id);
        throw itemsError;
      }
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
                setRows(rows.map((r, i) => (i === idx ? { ...r, product_name: e.target.value } : r)))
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
          {t("all")} ({orders.length})
        </Button>
        {ORDER_STATUSES.map((s) => (
          <Button
            key={s}
            size="sm"
            variant={statusFilter === s ? "default" : "outline"}
            onClick={() => setStatusFilter(s)}
          >
            {t(`status.${s}`)} ({counts.get(s) ?? 0})
          </Button>
        ))}
        {/* [CUSTOM EDIT] Courier Tracking: in-transit filter chip */}
        <Button
          size="sm"
          variant={statusFilter === "in-transit" ? "default" : "outline"}
          onClick={() => setStatusFilter("in-transit")}
        >
          <Truck className="size-4" /> {tc("inTransit")} ({inTransitCount})
        </Button>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 py-12 text-muted-foreground">
          <Loader2 className="size-5 animate-spin" /> {t("loading")}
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
                  <TableCell>
                    {t(`paymentMethod.${order.payment_method}`)} ·{" "}
                    {t(`paymentStatus.${order.payment_status}`)}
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
                  <Input value={newPhone} onChange={(e) => setNewPhone(e.target.value)} />
                </div>
              </div>
            )}
            <div>
              <Label>{t("address")}</Label>
              <Textarea value={address} onChange={(e) => setAddress(e.target.value)} rows={2} />
            </div>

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
                  <Badge className={STATUS_CLASSES[selected.status]} variant="secondary">
                    {t(`status.${selected.status}`)}
                  </Badge>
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

                <div>
                  <Label>{t("paymentStatusLabel")}</Label>
                  <Select
                    value={selected.payment_status}
                    disabled={!canEdit}
                    onValueChange={(v) =>
                      v && void updateOrder(selected, { payment_status: v as PaymentStatus })
                    }
                  >
                    <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {PAYMENT_STATUSES.map((s) => (
                        <SelectItem key={s} value={s}>{t(`paymentStatus.${s}`)}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t("paymentMethodLabel")}: {t(`paymentMethod.${selected.payment_method}`)}
                  </p>
                </div>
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
