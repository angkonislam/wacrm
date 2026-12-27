// [CUSTOM — Angkon's fork] Phase 2 #1: Facebook settings panel.
// Owner/admin only: connect a Page (long-lived Page access token
// paste — encrypted server-side, never shown again), webhook URL
// + verify token for the Meta app, enable/disable, status, and
// the exact Meta-side setup steps.

"use client";

import { useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { Copy, Loader2, MessagesSquare, RefreshCw } from "lucide-react";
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

interface FacebookSettings {
  pendingMigration: boolean;
  webhookUrl: string;
  connected: boolean;
  enabled: boolean;
  pageId: string | null;
  pageName: string | null;
  hasToken: boolean;
  verifyToken: string | null;
  lastEventAt: string | null;
  lastEventType: string | null;
  appSecretConfigured: boolean;
}

export function FacebookSettingsPanel() {
  const t = useTranslations("Facebook");
  const locale = useLocale();
  const { canManageMembers } = useAuth();
  const [settings, setSettings] = useState<FacebookSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [pageId, setPageId] = useState("");
  const [pageName, setPageName] = useState("");
  const [accessToken, setAccessToken] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/facebook/settings");
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as FacebookSettings;
      setSettings(data);
      setPageId(data.pageId ?? "");
      setPageName(data.pageName ?? "");
    } catch {
      toast.error(t("loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const post = async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      const res = await fetch("/api/facebook/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(String(res.status));
      setSettings((await res.json()) as FacebookSettings);
      toast.success(t("saved"));
    } catch {
      toast.error(t("saveFailed"));
    } finally {
      setBusy(false);
    }
  };

  const copy = async (value: string) => {
    await navigator.clipboard.writeText(value);
    toast.success(t("copied"));
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> {t("loading")}
      </div>
    );
  }
  if (!canManageMembers) {
    return <p className="text-sm text-muted-foreground">{t("adminOnly")}</p>;
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <MessagesSquare className="h-5 w-5" /> {t("settingsTitle")}
            {settings?.connected ? (
              <Badge>{t("connected")}</Badge>
            ) : (
              <Badge variant="secondary">{t("notConnected")}</Badge>
            )}
          </CardTitle>
          <CardDescription>{t("settingsDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {settings?.pendingMigration && (
            <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
              {t("pendingMigration")}
            </p>
          )}
          {settings && !settings.appSecretConfigured && (
            <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
              {t("appSecretMissing")}
            </p>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="fb-page-id">{t("pageId")}</Label>
              <Input
                id="fb-page-id"
                value={pageId}
                onChange={(e) => setPageId(e.target.value)}
                placeholder="1234567890"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="fb-page-name">{t("pageName")}</Label>
              <Input
                id="fb-page-name"
                value={pageName}
                onChange={(e) => setPageName(e.target.value)}
                placeholder="Miya'R Dokan"
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="fb-token">{t("accessToken")}</Label>
            <Input
              id="fb-token"
              type="password"
              value={accessToken}
              onChange={(e) => setAccessToken(e.target.value)}
              placeholder={settings?.hasToken ? t("tokenSaved") : "EAAB…"}
              autoComplete="off"
            />
            <p className="text-xs text-muted-foreground">{t("tokenHelp")}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              disabled={busy || !pageId.trim() || !accessToken.trim()}
              onClick={() =>
                void post({
                  action: "connect",
                  pageId,
                  pageName,
                  accessToken,
                }).then(() => setAccessToken(""))
              }
            >
              {t("connect")}
            </Button>
            {settings?.connected && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => void post({ action: "disconnect" })}
              >
                {t("disconnect")}
              </Button>
            )}
            <label className="ml-auto flex items-center gap-2 text-sm">
              {t("enabled")}
              <Switch
                checked={Boolean(settings?.connected && settings?.enabled)}
                disabled={busy || !settings?.connected}
                onCheckedChange={(checked) =>
                  void post({ action: "set-enabled", enabled: checked })
                }
              />
            </label>
          </div>

          <div className="space-y-3 border-t pt-4">
            <div className="space-y-1.5">
              <Label>{t("webhookUrl")}</Label>
              <div className="flex gap-2">
                <Input readOnly value={settings?.webhookUrl ?? ""} />
                <Button
                  variant="outline"
                  size="icon"
                  onClick={() => settings && void copy(settings.webhookUrl)}
                  aria-label={t("copy")}
                >
                  <Copy className="h-4 w-4" />
                </Button>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>{t("verifyToken")}</Label>
              <div className="flex gap-2">
                <Input readOnly value={settings?.verifyToken ?? ""} />
                <Button
                  variant="outline"
                  size="icon"
                  disabled={!settings?.verifyToken}
                  onClick={() =>
                    settings?.verifyToken && void copy(settings.verifyToken)
                  }
                  aria-label={t("copy")}
                >
                  <Copy className="h-4 w-4" />
                </Button>
                <Button
                  variant="outline"
                  size="icon"
                  disabled={busy}
                  onClick={() =>
                    void post({ action: "regenerate-verify-token" })
                  }
                  aria-label={t("regenerate")}
                >
                  <RefreshCw className="h-4 w-4" />
                </Button>
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              {`${t("lastEvent")}: `}
              {settings?.lastEventAt
                ? `${new Date(settings.lastEventAt).toLocaleString(locale)} (${settings.lastEventType ?? ""})`
                : t("never")}
            </p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("setupTitle")}</CardTitle>
        </CardHeader>
        <CardContent>
          <ol className="list-decimal space-y-2 pl-5 text-sm text-muted-foreground">
            <li>{t("setupStep1")}</li>
            <li>{t("setupStep2")}</li>
            <li>{t("setupStep3")}</li>
            <li>{t("setupStep4")}</li>
            <li>{t("setupStep5")}</li>
          </ol>
        </CardContent>
      </Card>
    </div>
  );
}
