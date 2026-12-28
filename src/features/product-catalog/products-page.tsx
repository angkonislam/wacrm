// [CUSTOM — Angkon's fork] Product Catalog page (roadmap #7).
// Search/filter, add/edit/archive, stock +/- with reason, CSV
// import/export, copy-ready product message. Data: migration 080;
// until it applies (merge to main) the page shows a friendly
// pending state — PR previews share the live DB.
"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  Archive,
  ArchiveRestore,
  Copy,
  Download,
  Loader2,
  Minus,
  Package,
  Pencil,
  Plus,
  Search,
  Upload,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { useRolePreview } from "@/features/role-permissions/view-as"; // [CUSTOM EDIT]
import { CURRENCIES, formatCurrency } from "@/lib/currency";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  isMissingProductsTable,
  isWooProduct,
  parseProductsCsv,
  productMessage,
  productsToCsv,
  stockState,
  type Product,
} from "./logic";

type StockFilter = "all" | "low" | "out" | "archived";

interface ProductForm {
  name: string;
  sku: string;
  price: number;
  compare_at_price: string;
  currency: string;
  stock_quantity: number;
  low_stock_threshold: number;
  category: string;
  image_url: string;
  product_url: string;
  description: string;
  is_active: boolean;
}

function coerceProduct(row: Record<string, unknown>): Product {
  const num = (v: unknown) => Number(v) || 0;
  return {
    ...(row as unknown as Product),
    price: num(row.price),
    compare_at_price:
      row.compare_at_price == null ? null : num(row.compare_at_price),
    stock_quantity: num(row.stock_quantity),
    low_stock_threshold: num(row.low_stock_threshold),
  };
}

export function ProductsPage() {
  const { can: canPerm } = useRolePreview(); // [CUSTOM EDIT] export switch
  const t = useTranslations("Products");
  const { accountId, user, defaultCurrency } = useAuth();
  const canEdit = useCan("send-messages"); // agent+; viewer read-only

  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [pendingMigration, setPendingMigration] = useState(false);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const [stockFilter, setStockFilter] = useState<StockFilter>("all");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [saving, setSaving] = useState(false);
  const [adjusting, setAdjusting] = useState<Product | null>(null);
  const [adjustDelta, setAdjustDelta] = useState(0);
  const [adjustNote, setAdjustNote] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const emptyForm = useCallback(
    (): ProductForm => ({
      name: "",
      sku: "",
      price: 0,
      compare_at_price: "",
      currency: defaultCurrency,
      stock_quantity: 0,
      low_stock_threshold: 5,
      category: "",
      image_url: "",
      product_url: "",
      description: "",
      is_active: true,
    }),
    [defaultCurrency],
  );
  const [form, setForm] = useState<ProductForm>(emptyForm);

  const load = useCallback(async () => {
    if (!accountId) return;
    setLoading(true);
    const supabase = createClient();
    const { data, error } = await supabase
      .from("products")
      .select("*")
      .eq("account_id", accountId)
      .order("name", { ascending: true })
      .limit(1000);
    if (error) {
      if (isMissingProductsTable(error)) setPendingMigration(true);
      else toast.error(t("loadFailed"));
      setLoading(false);
      return;
    }
    setPendingMigration(false);
    setProducts(
      ((data ?? []) as Record<string, unknown>[]).map(coerceProduct),
    );
    setLoading(false);
  }, [accountId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const categories = useMemo(
    () =>
      [...new Set(products.map((p) => p.category).filter(Boolean))].sort() as string[],
    [products],
  );

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (stockFilter === "archived") {
        if (p.is_active) return false;
      } else if (!p.is_active) {
        return false;
      }
      if (stockFilter === "low" && stockState(p) !== "low") return false;
      if (stockFilter === "out" && stockState(p) !== "out") return false;
      if (category !== "all" && p.category !== category) return false;
      if (!q) return true;
      return [p.name, p.sku ?? "", p.category ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [products, search, category, stockFilter]);

  const counts = useMemo(
    () => ({
      low: products.filter((p) => p.is_active && stockState(p) === "low").length,
      out: products.filter((p) => p.is_active && stockState(p) === "out").length,
      archived: products.filter((p) => !p.is_active).length,
    }),
    [products],
  );

  function openCreate() {
    setEditing(null);
    setForm(emptyForm());
    setFormOpen(true);
  }

  function openEdit(p: Product) {
    setEditing(p);
    setForm({
      name: p.name,
      sku: p.sku ?? "",
      price: p.price,
      compare_at_price:
        p.compare_at_price == null ? "" : String(p.compare_at_price),
      currency: p.currency,
      stock_quantity: p.stock_quantity,
      low_stock_threshold: p.low_stock_threshold,
      category: p.category ?? "",
      image_url: p.image_url ?? "",
      product_url: p.product_url ?? "",
      description: p.description ?? "",
      is_active: p.is_active,
    });
    setFormOpen(true);
  }

  async function handleSave() {
    if (!accountId || !user) return;
    if (!form.name.trim()) {
      toast.error(t("nameRequired"));
      return;
    }
    setSaving(true);
    const supabase = createClient();
    const row = {
      account_id: accountId,
      name: form.name.trim(),
      sku: form.sku.trim() || null,
      price: Math.max(0, form.price),
      compare_at_price: form.compare_at_price
        ? Math.max(0, Number(form.compare_at_price) || 0)
        : null,
      currency: form.currency,
      stock_quantity: Math.max(0, Math.trunc(form.stock_quantity) || 0),
      low_stock_threshold: Math.max(
        0,
        Math.trunc(form.low_stock_threshold) || 0,
      ),
      category: form.category.trim() || null,
      image_url: form.image_url.trim() || null,
      product_url: form.product_url.trim() || null,
      description: form.description.trim() || null,
      is_active: form.is_active,
    };
    const { error } = editing
      ? await supabase.from("products").update(row).eq("id", editing.id)
      : await supabase
          .from("products")
          .insert({ ...row, created_by: user.id });
    setSaving(false);
    if (error) {
      if (isMissingProductsTable(error)) setPendingMigration(true);
      else toast.error(t("saveFailed"));
      return;
    }
    toast.success(t("saved"));
    setFormOpen(false);
    await load();
  }

  async function toggleArchive(p: Product) {
    const supabase = createClient();
    const { error } = await supabase
      .from("products")
      .update({ is_active: !p.is_active })
      .eq("id", p.id);
    if (error) {
      toast.error(t("saveFailed"));
      return;
    }
    toast.success(t(p.is_active ? "archived" : "reactivated"));
    await load();
  }

  async function handleAdjust() {
    if (!adjusting || adjustDelta === 0) return;
    setSaving(true);
    const supabase = createClient();
    const { error } = await supabase.rpc("adjust_product_stock", {
      p_product_id: adjusting.id,
      p_delta: Math.trunc(adjustDelta),
      p_note: adjustNote.trim() || null,
    });
    setSaving(false);
    if (error) {
      if (isMissingProductsTable(error)) setPendingMigration(true);
      else toast.error(t("saveFailed"));
      return;
    }
    toast.success(t("stockUpdated"));
    setAdjusting(null);
    setAdjustDelta(0);
    setAdjustNote("");
    await load();
  }

  async function copyMessage(p: Product) {
    try {
      await navigator.clipboard.writeText(
        productMessage(p, (n) => formatCurrency(n, p.currency)),
      );
      toast.success(t("copied"));
    } catch {
      toast.error(t("copyFailed"));
    }
  }

  function exportCsv() {
    const blob = new Blob([productsToCsv(products)], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "products.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  async function importCsv(file: File) {
    if (!accountId || !user) return;
    try {
      const text = await file.text();
      const { rows, skippedLines } = parseProductsCsv(text, defaultCurrency);
      if (!rows.length) {
        toast.error(t("importFailed"));
        return;
      }
      const supabase = createClient();
      const bySku = new Map(
        products
          .filter((p) => p.sku)
          .map((p) => [p.sku!.trim().toLowerCase(), p]),
      );
      let created = 0;
      let updated = 0;
      for (const row of rows) {
        const existing = row.sku
          ? bySku.get(row.sku.trim().toLowerCase())
          : undefined;
        const payload = {
          ...row,
          account_id: accountId,
          last_stock_adjustment_note: "CSV import",
          last_stock_adjusted_at: new Date().toISOString(),
        };
        const { error } = existing
          ? await supabase.from("products").update(payload).eq("id", existing.id)
          : await supabase
              .from("products")
              .insert({ ...payload, created_by: user.id });
        if (error) throw error;
        if (existing) updated++;
        else created++;
      }
      toast.success(
        t("importDone", { created, updated, skipped: skippedLines.length }),
      );
      await load();
    } catch (error) {
      if (isMissingProductsTable(error)) setPendingMigration(true);
      else toast.error(t("importFailed"));
    }
  }

  if (pendingMigration) {
    return (
      <div className="mx-auto max-w-lg py-16 text-center">
        <Package className="mx-auto mb-4 size-10 text-muted-foreground" />
        <h1 className="text-xl font-semibold">{t("pendingTitle")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{t("pendingBody")}</p>
      </div>
    );
  }

  const filters: { key: StockFilter; label: string }[] = [
    { key: "all", label: t("filterAll") },
    { key: "low", label: `${t("filterLow")} (${counts.low})` },
    { key: "out", label: `${t("filterOut")} (${counts.out})` },
    { key: "archived", label: `${t("filterArchived")} (${counts.archived})` },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold">
            <Package className="size-6 text-primary" /> {t("title")}
          </h1>
          <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canPerm("agentExport") && (<Button variant="outline" onClick={exportCsv}>
            <Download className="size-4" /> {t("exportCsv")}
          </Button>)}
          {canEdit && (
            <>
              <Button variant="outline" onClick={() => fileRef.current?.click()}>
                <Upload className="size-4" /> {t("importCsv")}
              </Button>
              <input
                ref={fileRef}
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void importCsv(file);
                  e.target.value = "";
                }}
              />
              <Button onClick={openCreate}>
                <Plus className="size-4" /> {t("newProduct")}
              </Button>
            </>
          )}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{t("importHint")}</p>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-52 flex-1 sm:max-w-xs">
          <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
          <Input
            className="pl-9"
            placeholder={t("searchPlaceholder")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Select value={category} onValueChange={(v) => setCategory(v ?? "all")}>
          <SelectTrigger className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("allCategories")}</SelectItem>
            {categories.map((c) => (
              <SelectItem key={c} value={c}>
                {c}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {filters.map((f) => (
          <Button
            key={f.key}
            size="sm"
            variant={stockFilter === f.key ? "default" : "outline"}
            onClick={() => setStockFilter(f.key)}
          >
            {f.label}
          </Button>
        ))}
      </div>

      {loading ? (
        <div className="flex items-center gap-2 py-12 text-muted-foreground">
          <Loader2 className="size-5 animate-spin" /> {t("loading")}
        </div>
      ) : visible.length === 0 ? (
        <div className="py-12 text-center text-muted-foreground">
          <p className="font-medium">{t("empty")}</p>
          <p className="text-sm">{t("emptyHint")}</p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("colProduct")}</TableHead>
                <TableHead>{t("colPrice")}</TableHead>
                <TableHead>{t("colStock")}</TableHead>
                <TableHead>{t("colCategory")}</TableHead>
                <TableHead className="text-right">{t("colActions")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((p) => {
                const state = stockState(p);
                return (
                  <TableRow key={p.id}>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        {p.image_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={p.image_url}
                            alt=""
                            className="size-10 rounded-md object-cover"
                          />
                        ) : (
                          <div className="flex size-10 items-center justify-center rounded-md bg-muted">
                            <Package className="size-5 text-muted-foreground" />
                          </div>
                        )}
                        <div>
                          <p className="font-medium">{p.name}</p>
                          <p className="text-xs text-muted-foreground">
                            {p.sku ?? "—"}
                            {isWooProduct(p) && (
                              <Badge variant="secondary" className="ml-2">
                                {t("wooBadge")}
                              </Badge>
                            )}
                            {!p.is_active && (
                              <Badge variant="outline" className="ml-2">
                                {t("archivedBadge")}
                              </Badge>
                            )}
                          </p>
                          {p.last_stock_adjustment_note && (
                            <p className="text-xs text-muted-foreground">
                              {t("lastAdjustment")}: {p.last_stock_adjustment_note}
                            </p>
                          )}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      {formatCurrency(p.price, p.currency)}
                      {p.compare_at_price && p.compare_at_price > p.price && (
                        <span className="ml-1 text-xs text-muted-foreground line-through">
                          {formatCurrency(p.compare_at_price, p.currency)}
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      <span className="mr-2 font-medium">{p.stock_quantity}</span>
                      {state === "out" && (
                        <Badge className="bg-red-500/15 text-red-700 dark:text-red-400" variant="secondary">
                          {t("outBadge")}
                        </Badge>
                      )}
                      {state === "low" && (
                        <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-400" variant="secondary">
                          {t("lowBadge")}
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell>{p.category ?? "—"}</TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t("copyMessage")}
                          title={t("copyMessage")}
                          onClick={() => void copyMessage(p)}
                        >
                          <Copy className="size-4" />
                        </Button>
                        {canEdit && (
                          <>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={t("stockAdjustTitle")}
                              title={t("stockAdjustTitle")}
                              onClick={() => {
                                setAdjusting(p);
                                setAdjustDelta(0);
                                setAdjustNote("");
                              }}
                            >
                              <Minus className="size-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={t("edit")}
                              title={t("edit")}
                              onClick={() => openEdit(p)}
                            >
                              <Pencil className="size-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={t(p.is_active ? "archive" : "reactivate")}
                              title={t(p.is_active ? "archive" : "reactivate")}
                              onClick={() => void toggleArchive(p)}
                            >
                              {p.is_active ? (
                                <Archive className="size-4" />
                              ) : (
                                <ArchiveRestore className="size-4" />
                              )}
                            </Button>
                          </>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t(editing ? "editTitle" : "addTitle")}</DialogTitle>
            <DialogDescription>{t("formHint")}</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <Label>{t("name")}</Label>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div>
              <Label>{t("sku")}</Label>
              <Input value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} />
            </div>
            <div>
              <Label>{t("category")}</Label>
              <Input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} />
            </div>
            <div>
              <Label>{t("price")}</Label>
              <Input type="number" min={0} step="0.01" value={form.price}
                onChange={(e) => setForm({ ...form, price: Number(e.target.value) || 0 })} />
            </div>
            <div>
              <Label>{t("compareAtPrice")}</Label>
              <Input type="number" min={0} step="0.01" value={form.compare_at_price}
                onChange={(e) => setForm({ ...form, compare_at_price: e.target.value })} />
            </div>
            <div>
              <Label>{t("currency")}</Label>
              <Select value={form.currency} onValueChange={(v) => setForm({ ...form, currency: v ?? defaultCurrency })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {CURRENCIES.map((c) => (
                    <SelectItem key={c.code} value={c.code}>{c.code} ({c.symbol})</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>{t("stock")}</Label>
              <Input type="number" min={0} value={form.stock_quantity}
                onChange={(e) => setForm({ ...form, stock_quantity: Number(e.target.value) || 0 })} />
            </div>
            <div>
              <Label>{t("lowThreshold")}</Label>
              <Input type="number" min={0} value={form.low_stock_threshold}
                onChange={(e) => setForm({ ...form, low_stock_threshold: Number(e.target.value) || 0 })} />
            </div>
            <div className="flex items-end gap-2 pb-1">
              <Switch checked={form.is_active}
                onCheckedChange={(v) => setForm({ ...form, is_active: v })} />
              <Label>{t("active")}</Label>
            </div>
            <div className="col-span-2">
              <Label>{t("imageUrl")}</Label>
              <Input value={form.image_url} onChange={(e) => setForm({ ...form, image_url: e.target.value })} />
            </div>
            <div className="col-span-2">
              <Label>{t("productUrl")}</Label>
              <Input value={form.product_url} onChange={(e) => setForm({ ...form, product_url: e.target.value })} />
            </div>
            <div className="col-span-2">
              <Label>{t("description")}</Label>
              <Textarea value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setFormOpen(false)}>{t("cancel")}</Button>
            <Button disabled={saving} onClick={() => void handleSave()}>
              {saving && <Loader2 className="size-4 animate-spin" />} {t("save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!adjusting} onOpenChange={(open) => !open && setAdjusting(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("stockAdjustTitle")}</DialogTitle>
            <DialogDescription>
              {adjusting?.name} — {t("stock")}: {adjusting?.stock_quantity}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>{t("delta")}</Label>
              <Input type="number" value={adjustDelta}
                onChange={(e) => setAdjustDelta(Number(e.target.value) || 0)} />
              <p className="mt-1 text-xs text-muted-foreground">{t("stockAdjustHint")}</p>
            </div>
            <div>
              <Label>{t("reason")}</Label>
              <Input value={adjustNote} placeholder={t("reasonPlaceholder")}
                onChange={(e) => setAdjustNote(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAdjusting(null)}>{t("cancel")}</Button>
            <Button disabled={saving || adjustDelta === 0} onClick={() => void handleAdjust()}>
              {saving && <Loader2 className="size-4 animate-spin" />} {t("adjust")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
