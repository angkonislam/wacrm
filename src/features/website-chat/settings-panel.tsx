// [CUSTOM — Angkon's fork] Phase 2 #3: Website settings panel.
// Owner/admin only: widget title/greeting/brand color, allowed
// domains (CORS allowlist), name+phone capture toggle, public
// site key + one-line install snippet, enable/disable, status.
// Installing the snippet on miyardokan.com is a separate step
// Angkon approves later — this panel only prepares it.

"use client";

import { useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { Copy, Globe, Loader2, RefreshCw } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

interface WebsiteSettings {
  pendingMigration: boolean;
  enabled: boolean;
  siteKey: string | null;
  snippet: string | null;
  config: {
    title: string;
    greeting: string;
    color: string;
    allowedDomains: string[];
    requireContact: boolean;
  };
  lastEventAt: string | null;
  lastEventType: string | null;
}

export function WebsiteSettingsPanel() {
  const t = useTranslations("Website");
  const locale = useLocale();
  const { canManageMembers } = useAuth();
  const [settings, setSettings] = useState<WebsiteSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState("");
  const [greeting, setGreeting] = useState("");
  const [color, setColor] = useState("#14532d");
  const [domains, setDomains] = useState("");
  const [requireContact, setRequireContact] = useState(true);

  const apply = useCallback((data: WebsiteSettings) => {
    setSettings(data);
    setTitle(data.config.title);
    setGreeting(data.config.greeting);
    setColor(data.config.color);
    setDomains(data.config.allowedDomains.join("\n"));
    setRequireContact(data.config.requireContact);
  }, []);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/website/settings");
      if (!res.ok) throw new Error(String(res.status));
      apply((await res.json()) as WebsiteSettings);
    } catch {
      toast.error(t("loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [apply, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const post = async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      const res = await fetch("/api/website/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(String(res.status));
      apply((await res.json()) as WebsiteSettings);
      toast.success(t("saved"));
    } catch {
      toast.error(t("saveFailed"));
    } finally {
      setBusy(false);
    }
  };

  const copy = async (text: string) => {
    await navigator.clipboard.writeText(text);
    toast.success(t("copied"));
  };

  if (loading) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> {t("loading")}
      </p>
    );
  }
  if (!canManageMembers) {
    return <p className="text-sm text-muted-foreground">{t("adminOnly")}</p>;
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Globe className="h-5 w-5" /> {t("settingsTitle")}
          <Badge variant={settings?.siteKey ? "default" : "secondary"}>
            {settings?.siteKey ? t("ready") : t("notReady")}
          </Badge>
        </CardTitle>
        <CardDescription>{t("settingsDescription")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {settings?.pendingMigration && (
          <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
            {t("pendingMigration")}
          </p>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="web-title">{t("widgetTitle")}</Label>
            <Input
              id="web-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="web-color">{t("brandColor")}</Label>
            <div className="flex items-center gap-2">
              <input
                id="web-color"
                type="color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                className="h-9 w-12 cursor-pointer rounded-md border bg-transparent"
              />
              <Input
                value={color}
                onChange={(e) => setColor(e.target.value)}
                className="font-mono"
              />
            </div>
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="web-greeting">{t("greeting")}</Label>
          <Textarea
            id="web-greeting"
            value={greeting}
            onChange={(e) => setGreeting(e.target.value)}
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="web-domains">{t("allowedDomains")}</Label>
          <Textarea
            id="web-domains"
            value={domains}
            onChange={(e) => setDomains(e.target.value)}
            placeholder={"miyardokan.com"}
            className="font-mono"
          />
          <p className="text-xs text-muted-foreground">
            {t("allowedDomainsHelp")}
          </p>
        </div>

        <label className="flex items-center justify-between gap-3 rounded-md border p-3">
          <span className="text-sm">
            {t("requireContact")}
            <span className="block text-xs text-muted-foreground">
              {t("requireContactHelp")}
            </span>
          </span>
          <Switch
            checked={requireContact}
            onCheckedChange={setRequireContact}
          />
        </label>

        <Button
          disabled={busy}
          onClick={() =>
            void post({
              action: "save-config",
              config: {
                title,
                greeting,
                color,
                allowedDomains: domains
                  .split(/[\n,]/)
                  .map((d) => d.trim())
                  .filter(Boolean),
                requireContact,
              },
            })
          }
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          {t("save")}
        </Button>

        {settings?.snippet && (
          <div className="space-y-1.5 border-t pt-4">
            <Label>{t("installSnippet")}</Label>
            <div className="flex gap-2">
              <Input readOnly value={settings.snippet} className="font-mono text-xs" />
              <Button
                variant="outline"
                size="icon"
                onClick={() => void copy(settings.snippet ?? "")}
                aria-label={t("copy")}
              >
                <Copy className="h-4 w-4" />
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">{t("snippetHelp")}</p>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 border-t pt-4">
          <label className="flex items-center gap-2 text-sm">
            <Switch
              checked={Boolean(settings?.siteKey && settings?.enabled)}
              disabled={busy || !settings?.siteKey}
              onCheckedChange={(enabled) =>
                void post({ action: "set-enabled", enabled })
              }
            />
            {t("enabled")}
          </label>
          {settings?.siteKey && (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => void post({ action: "regenerate-key" })}
            >
              <RefreshCw className="h-4 w-4" /> {t("regenerateKey")}
            </Button>
          )}
          <span className="text-xs text-muted-foreground">
            {`${t("lastEvent")}: `}
            {settings?.lastEventAt
              ? `${settings.lastEventType ?? ""} · ${new Date(settings.lastEventAt).toLocaleString(locale)}`
              : t("never")}
          </span>
        </div>

        <div className="space-y-1 border-t pt-4 text-sm">
          <p className="font-medium">{t("setupTitle")}</p>
          <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
            <li>{t("setupStep1")}</li>
            <li>{t("setupStep2")}</li>
            <li>{t("setupStep3")}</li>
            <li>{t("setupStep4")}</li>
          </ol>
        </div>
      </CardContent>
    </Card>
  );
}
