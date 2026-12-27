// [CUSTOM — Angkon's fork] Phase 2 #4: TikTok settings panel.
// Owner/admin only: connect a TikTok Business account
// (business_id/open_id + @username + developer app ID +
// access token paste — encrypted server-side, never shown
// again), webhook URL for the TikTok developer app,
// enable/disable, status, and the approval + setup steps.
// Backend connect is deferred until TikTok grants Business
// Messaging API access (security review).

"use client";

import { useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { Copy, Loader2, Music2, RefreshCw } from "lucide-react";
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

interface TikTokSettings {
  pendingMigration: boolean;
  webhookUrl: string;
  connected: boolean;
  enabled: boolean;
  businessId: string | null;
  username: string | null;
  appId: string | null;
  hasToken: boolean;
  verifyToken: string | null;
  lastEventAt: string | null;
  lastEventType: string | null;
  appSecretConfigured: boolean;
}

export function TikTokSettingsPanel() {
  const t = useTranslations("TikTok");
  const locale = useLocale();
  const { canManageMembers } = useAuth();
  const [settings, setSettings] = useState<TikTokSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [businessId, setBusinessId] = useState("");
  const [username, setUsername] = useState("");
  const [appId, setAppId] = useState("");
  const [accessToken, setAccessToken] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/tiktok/settings");
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as TikTokSettings;
      setSettings(data);
      setBusinessId(data.businessId ?? "");
      setUsername(data.username ?? "");
      setAppId(data.appId ?? "");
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
      const res = await fetch("/api/tiktok/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(String(res.status));
      setSettings((await res.json()) as TikTokSettings);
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
            <Music2 className="h-5 w-5" /> {t("settingsTitle")}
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
              <Label htmlFor="tt-business-id">{t("businessId")}</Label>
              <Input
                id="tt-business-id"
                value={businessId}
                onChange={(e) => setBusinessId(e.target.value)}
                placeholder="1234567890"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tt-username">{t("username")}</Label>
              <Input
                id="tt-username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="miyardokan"
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tt-app-id">{t("appId")}</Label>
            <Input
              id="tt-app-id"
              value={appId}
              onChange={(e) => setAppId(e.target.value)}
              placeholder="1234567890"
            />
            <p className="text-xs text-muted-foreground">{t("appIdHelp")}</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tt-token">{t("accessToken")}</Label>
            <Input
              id="tt-token"
              type="password"
              value={accessToken}
              onChange={(e) => setAccessToken(e.target.value)}
              placeholder={settings?.hasToken ? t("tokenSaved") : "act.…"}
              autoComplete="off"
            />
            <p className="text-xs text-muted-foreground">{t("tokenHelp")}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              disabled={busy || !businessId.trim() || !accessToken.trim()}
              onClick={() =>
                void post({
                  action: "connect",
                  businessId,
                  username,
                  appId,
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
