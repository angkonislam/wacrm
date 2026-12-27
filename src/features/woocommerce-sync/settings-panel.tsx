// [CUSTOM — Angkon's fork] WooCommerce Sync settings panel
// (roadmap #2). Owner/admin only: webhook URL + one-time secret
// generation, enable/disable, connection status, and the exact
// WooCommerce-side setup steps. Secret plaintext is shown once
// (from the generate response) and never stored in the browser.

"use client";

import { useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { Copy, Loader2, RefreshCw, ShoppingCart } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface WooSettings {
  pendingMigration: boolean;
  webhookUrl: string;
  enabled: boolean;
  hasSecret: boolean;
  storeUrl: string | null;
  lastEventAt: string | null;
  lastEventTopic: string | null;
  lastOrderSyncedAt: string | null;
  secret?: string;
}

export function WooCommerceSettingsPanel() {
  const t = useTranslations("WooCommerce");
  const locale = useLocale();
  const { canManageMembers } = useAuth();
  const [settings, setSettings] = useState<WooSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [shownSecret, setShownSecret] = useState<string | null>(null);
  const [confirmRegenerate, setConfirmRegenerate] = useState(false);
  const [storeUrl, setStoreUrl] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/woocommerce/settings");
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as WooSettings;
      setSettings(data);
      setStoreUrl(data.storeUrl ?? "");
    } catch {
      toast.error(t("loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (canManageMembers) void load();
    else setLoading(false);
  }, [canManageMembers, load]);

  const act = useCallback(
    async (body: Record<string, unknown>) => {
      setBusy(true);
      try {
        const res = await fetch("/api/woocommerce/settings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const data = (await res.json().catch(() => ({}))) as WooSettings & {
          error?: string;
        };
        if (!res.ok) throw new Error(data.error ?? String(res.status));
        setSettings(data);
        if (data.secret) setShownSecret(data.secret);
        return true;
      } catch {
        toast.error(t("saveFailed"));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [t],
  );

  const copy = useCallback(
    async (value: string) => {
      try {
        await navigator.clipboard.writeText(value);
        toast.success(t("copied"));
      } catch {
        toast.error(t("copyFailed"));
      }
    },
    [t],
  );

  if (!canManageMembers) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShoppingCart className="size-5 text-primary" /> {t("title")}
          </CardTitle>
          <CardDescription>{t("adminOnly")}</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-12 text-muted-foreground">
        <Loader2 className="size-5 animate-spin" /> {t("loading")}
      </div>
    );
  }

  if (settings?.pendingMigration) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShoppingCart className="size-5 text-primary" /> {t("title")}
          </CardTitle>
          <CardDescription>{t("pendingMigrationBody")}</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const fmt = (iso: string | null) =>
    iso
      ? new Intl.DateTimeFormat(locale, {
          dateStyle: "medium",
          timeStyle: "short",
        }).format(new Date(iso))
      : t("never");

  const connected = Boolean(settings?.hasSecret && settings?.lastEventAt);

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            <ShoppingCart className="size-5 text-primary" /> {t("title")}
            <Badge variant={connected ? "default" : "secondary"}>
              {connected ? t("statusConnected") : t("statusNotConnected")}
            </Badge>
          </CardTitle>
          <CardDescription>{t("subtitle")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="flex items-center justify-between gap-4">
            <div>
              <Label>{t("enabledLabel")}</Label>
              <p className="text-sm text-muted-foreground">
                {t("enabledHint")}
              </p>
            </div>
            <Switch
              checked={Boolean(settings?.hasSecret && settings?.enabled)}
              disabled={busy || !settings?.hasSecret}
              onCheckedChange={(v) => void act({ action: "set-enabled", enabled: v })}
            />
          </div>

          <div className="space-y-2">
            <Label>{t("webhookUrlLabel")}</Label>
            <div className="flex gap-2">
              <Input readOnly value={settings?.webhookUrl ?? ""} />
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label={t("copy")}
                onClick={() => void copy(settings?.webhookUrl ?? "")}
              >
                <Copy className="size-4" />
              </Button>
            </div>
            <p className="text-sm text-muted-foreground">
              {t("webhookUrlHint")}
            </p>
          </div>

          <div className="space-y-2">
            <Label>{t("secretLabel")}</Label>
            {shownSecret ? (
              <>
                <div className="flex gap-2">
                  <Input readOnly value={shownSecret} />
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label={t("copy")}
                    onClick={() => void copy(shownSecret)}
                  >
                    <Copy className="size-4" />
                  </Button>
                </div>
                <p className="text-sm font-medium text-amber-600 dark:text-amber-400">
                  {t("secretShownOnce")}
                </p>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">
                {settings?.hasSecret ? t("secretSet") : t("secretNotSet")}
              </p>
            )}
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() =>
                settings?.hasSecret
                  ? setConfirmRegenerate(true)
                  : void act({ action: "generate-secret" })
              }
            >
              <RefreshCw className="size-4" />
              {settings?.hasSecret ? t("regenerateSecret") : t("generateSecret")}
            </Button>
          </div>

          <div className="space-y-2">
            <Label>{t("storeUrlLabel")}</Label>
            <div className="flex gap-2">
              <Input
                value={storeUrl}
                onChange={(e) => setStoreUrl(e.target.value)}
                placeholder="https://miyardokan.com"
              />
              <Button
                type="button"
                variant="outline"
                disabled={busy || storeUrl === (settings?.storeUrl ?? "")}
                onClick={() =>
                  void act({ action: "set-store-url", storeUrl }).then(
                    (ok) => ok && toast.success(t("saved")),
                  )
                }
              >
                {t("save")}
              </Button>
            </div>
          </div>

          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">{t("lastEvent")}</dt>
              <dd>
                {fmt(settings?.lastEventAt ?? null)}
                {settings?.lastEventTopic
                  ? ` (${settings.lastEventTopic})`
                  : ""}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t("lastOrderSynced")}</dt>
              <dd>{fmt(settings?.lastOrderSyncedAt ?? null)}</dd>
            </div>
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("setupTitle")}</CardTitle>
          <CardDescription>{t("setupHint")}</CardDescription>
        </CardHeader>
        <CardContent>
          <ol className="list-decimal space-y-2 pl-5 text-sm">
            <li>{t("setupStep1")}</li>
            <li>{t("setupStep2")}</li>
            <li>{t("setupStep3")}</li>
            <li>{t("setupStep4")}</li>
            <li>{t("setupStep5")}</li>
            <li>{t("setupStep6")}</li>
            {/* [CUSTOM EDIT] Product Catalog (roadmap #7) */}
            <li>{t("setupStep7")}</li>
          </ol>
        </CardContent>
      </Card>

      <Dialog open={confirmRegenerate} onOpenChange={setConfirmRegenerate}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("regenerateTitle")}</DialogTitle>
            <DialogDescription>{t("regenerateBody")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setConfirmRegenerate(false)}
            >
              {t("cancel")}
            </Button>
            <Button
              disabled={busy}
              onClick={() => {
                setConfirmRegenerate(false);
                void act({ action: "generate-secret" });
              }}
            >
              {t("regenerateSecret")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
