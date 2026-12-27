// [CUSTOM — Angkon's fork] AI Sales Agent settings panel
// (feature 6 of 8, 2026-12-27; registry row 28).
// Owner/admin only: master + per-channel toggles (all OFF by
// default), draft vs auto mode, shop rules, handover keywords,
// model/base-URL overrides (key stays env-only), test box that
// sends nothing, and the usage log.

"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { AlertTriangle, Bot, Loader2 } from "lucide-react";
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
import {
  AI_CHANNELS,
  DEFAULT_SETTINGS,
  type AiAgentSettings,
  type AiChannel,
} from "./logic";

interface Usage {
  todayCount: number;
  todayTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  recent: {
    mode: string;
    channel: string | null;
    model: string;
    total_tokens: number;
    outcome: string | null;
    created_at: string;
  }[];
}

interface TestResult {
  draft: string;
  action: string;
  handoverReason: string | null;
  grounding: { productCount: number; productNames: string[] };
  orderSummary: string | null;
}

const CHANNEL_LABEL_KEY: Record<AiChannel, string> = {
  whatsapp: "channelWhatsapp",
  facebook: "channelFacebook",
  instagram: "channelInstagram",
  tiktok: "channelTiktok",
  website: "channelWebsite",
};

export function AiSalesAgentSettingsPanel() {
  const t = useTranslations("AiSalesAgent");
  const { canManageMembers } = useAuth();
  const [settings, setSettings] = useState<AiAgentSettings>({
    ...DEFAULT_SETTINGS,
  });
  const [keywordsText, setKeywordsText] = useState("");
  const [pendingMigration, setPendingMigration] = useState(false);
  const [keyConfigured, setKeyConfigured] = useState(false);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [testText, setTestText] = useState("");
  const [testChannel, setTestChannel] = useState<AiChannel>("whatsapp");
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [testing, setTesting] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/ai-sales-agent", { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as {
        settings: AiAgentSettings;
        pendingMigration: boolean;
        keyConfigured: boolean;
        usage: Usage | null;
      };
      setSettings(data.settings);
      setKeywordsText(data.settings.handoverKeywords.join("\n"));
      setPendingMigration(data.pendingMigration);
      setKeyConfigured(data.keyConfigured);
      setUsage(data.usage);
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

  const save = useCallback(async () => {
    setBusy(true);
    try {
      const payload: AiAgentSettings = {
        ...settings,
        handoverKeywords: keywordsText
          .split("\n")
          .map((k) => k.trim())
          .filter(Boolean),
      };
      const res = await fetch("/api/ai-sales-agent", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ settings: payload }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        settings?: AiAgentSettings;
        error?: string;
      };
      if (!res.ok || !data.settings) throw new Error(data.error ?? "save");
      setSettings(data.settings);
      toast.success(t("saved"));
    } catch {
      toast.error(t("saveFailed"));
    } finally {
      setBusy(false);
    }
  }, [settings, keywordsText, t]);

  const runTest = useCallback(async () => {
    if (!testText.trim()) return;
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch("/api/ai-sales-agent/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel: testChannel, text: testText }),
      });
      const data = (await res.json().catch(() => ({}))) as TestResult & {
        error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? "test");
      setTestResult(data);
      void load();
    } catch {
      toast.error(t("testFailed"));
    } finally {
      setTesting(false);
    }
  }, [testText, testChannel, t, load]);

  if (!canManageMembers) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Bot className="h-5 w-5" /> {t("title")}
          </CardTitle>
          <CardDescription>{t("adminOnly")}</CardDescription>
        </CardHeader>
      </Card>
    );
  }
  if (loading) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> {t("title")}…
      </div>
    );
  }

  const numField = (
    label: string,
    value: number,
    onChange: (n: number) => void,
    step = "1",
  ) => (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <Input
        type="number"
        min="0"
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value) || 0)}
      />
    </div>
  );

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Bot className="h-5 w-5" /> {t("title")}
            <Badge variant={settings.enabled ? "default" : "secondary"}>
              {settings.enabled ? settings.mode : "off"}
            </Badge>
          </CardTitle>
          <CardDescription>{t("desc")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {pendingMigration && (
            <p className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              {t("pendingMigration")}
            </p>
          )}
          <p className="text-sm text-muted-foreground">
            {keyConfigured ? t("keyConfigured") : t("keyMissing")}
          </p>
          <p className="flex items-start gap-2 rounded-lg border p-3 text-sm">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            {t("costWarning")}
          </p>

          <div className="flex items-center justify-between gap-4">
            <div>
              <Label>{t("enabled")}</Label>
              <p className="text-xs text-muted-foreground">{t("enabledHint")}</p>
            </div>
            <Switch
              checked={settings.enabled}
              onCheckedChange={(v) => setSettings({ ...settings, enabled: v })}
            />
          </div>

          <div className="space-y-1.5">
            <Label>{t("mode")}</Label>
            <select
              className="w-full rounded-md border bg-background px-3 py-2 text-sm"
              value={settings.mode}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  mode: e.target.value === "auto" ? "auto" : "draft",
                })
              }
            >
              <option value="draft">{t("modeDraft")}</option>
              <option value="auto">{t("modeAuto")}</option>
            </select>
            <p className="text-xs text-muted-foreground">{t("modeHint")}</p>
          </div>

          <div className="space-y-2">
            <Label>{t("channels")}</Label>
            {AI_CHANNELS.map((channel) => (
              <div
                key={channel}
                className="flex items-center justify-between gap-4"
              >
                <span className="text-sm">{t(CHANNEL_LABEL_KEY[channel])}</span>
                <Switch
                  checked={settings.channels[channel]}
                  onCheckedChange={(v) =>
                    setSettings({
                      ...settings,
                      channels: { ...settings.channels, [channel]: v },
                    })
                  }
                />
              </div>
            ))}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>{t("model")}</Label>
              <Input
                value={settings.model ?? ""}
                placeholder="gemini-2.5-flash"
                onChange={(e) =>
                  setSettings({ ...settings, model: e.target.value || null })
                }
              />
              <p className="text-xs text-muted-foreground">{t("modelHint")}</p>
            </div>
            <div className="space-y-1.5">
              <Label>{t("baseUrl")}</Label>
              <Input
                value={settings.baseUrl ?? ""}
                placeholder="https://generativelanguage.googleapis.com/v1beta/openai"
                onChange={(e) =>
                  setSettings({ ...settings, baseUrl: e.target.value || null })
                }
              />
              <p className="text-xs text-muted-foreground">{t("baseUrlHint")}</p>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>{t("shopRules")}</Label>
            <Textarea
              rows={5}
              value={settings.shopRules}
              placeholder={t("shopRulesPlaceholder")}
              onChange={(e) =>
                setSettings({ ...settings, shopRules: e.target.value })
              }
            />
            <p className="text-xs text-muted-foreground">{t("shopRulesHint")}</p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {numField(t("deliveryCharge"), settings.deliveryCharge, (n) =>
              setSettings({ ...settings, deliveryCharge: n }),
            "0.01")}
            <div className="space-y-1.5">
              <Label>{t("language")}</Label>
              <select
                className="w-full rounded-md border bg-background px-3 py-2 text-sm"
                value={settings.language}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    language: e.target.value as AiAgentSettings["language"],
                  })
                }
              >
                <option value="auto">{t("languageAuto")}</option>
                <option value="bn">{t("languageBn")}</option>
                <option value="en">{t("languageEn")}</option>
                <option value="banglish">{t("languageBanglish")}</option>
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>{t("paymentLink")}</Label>
            <Input
              value={settings.paymentLink ?? ""}
              placeholder="https://…"
              onChange={(e) =>
                setSettings({
                  ...settings,
                  paymentLink: e.target.value || null,
                })
              }
            />
            <p className="text-xs text-muted-foreground">{t("paymentLinkHint")}</p>
          </div>

          <div className="space-y-1.5">
            <Label>{t("handoverKeywords")}</Label>
            <Textarea
              rows={6}
              value={keywordsText}
              onChange={(e) => setKeywordsText(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">{t("handoverHint")}</p>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            {numField(t("maxTurns"), settings.maxTurnsPerDay, (n) =>
              setSettings({ ...settings, maxTurnsPerDay: n }),
            )}
            {numField(t("cooldown"), settings.cooldownSeconds, (n) =>
              setSettings({ ...settings, cooldownSeconds: n }),
            )}
            {numField(t("takeover"), settings.takeoverMinutes, (n) =>
              setSettings({ ...settings, takeoverMinutes: n }),
            )}
          </div>

          <Button onClick={() => void save()} disabled={busy || pendingMigration}>
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {t("save")}
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("testTitle")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex gap-2">
            <select
              className="rounded-md border bg-background px-3 py-2 text-sm"
              value={testChannel}
              onChange={(e) => setTestChannel(e.target.value as AiChannel)}
            >
              {AI_CHANNELS.map((channel) => (
                <option key={channel} value={channel}>
                  {t(CHANNEL_LABEL_KEY[channel])}
                </option>
              ))}
            </select>
            <Input
              value={testText}
              placeholder={t("testPlaceholder")}
              onChange={(e) => setTestText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void runTest();
              }}
            />
            <Button onClick={() => void runTest()} disabled={testing}>
              {testing && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t("testRun")}
            </Button>
          </div>
          {testResult && (
            <div className="space-y-2 rounded-lg border p-3 text-sm">
              <p className="text-xs text-muted-foreground">
                {t("testGrounding", {
                  count: testResult.grounding.productCount,
                })}
                {testResult.grounding.productNames.length > 0 &&
                  `: ${testResult.grounding.productNames.join(", ")}`}
              </p>
              {testResult.action === "handover" ? (
                <p>
                  {t("testHandover", {
                    reason: testResult.handoverReason ?? "handover",
                  })}
                </p>
              ) : (
                <>
                  <p className="text-xs font-medium">{t("testDraft")}</p>
                  <p className="whitespace-pre-wrap">{testResult.draft}</p>
                  {testResult.orderSummary && (
                    <pre className="whitespace-pre-wrap rounded bg-muted p-2 text-xs">
                      {testResult.orderSummary}
                    </pre>
                  )}
                </>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("usageTitle")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          {!usage || usage.recent.length === 0 ? (
            <p className="text-muted-foreground">{t("usageEmpty")}</p>
          ) : (
            <>
              <p>
                {t("usageToday", {
                  count: usage.todayCount,
                  tokens: usage.todayTokens,
                })}
              </p>
              <p>{t("usageTotal", { tokens: usage.totalTokens })}</p>
              {usage.estimatedCostUsd > 0 && (
                <p>
                  {t("usageCost", {
                    cost: usage.estimatedCostUsd.toFixed(4),
                  })}
                </p>
              )}
              <ul className="space-y-1 text-xs text-muted-foreground">
                {usage.recent.map((row, i) => (
                  <li key={i}>
                    {new Date(row.created_at).toLocaleString()} · {row.mode} ·{" "}
                    {row.channel ?? "-"} · {row.model} · {row.total_tokens}{" "}
                    tokens · {row.outcome ?? "-"}
                  </li>
                ))}
              </ul>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
