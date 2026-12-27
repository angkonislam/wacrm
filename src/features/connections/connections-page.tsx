// [CUSTOM — Angkon's fork] Connections hub page (2026-12-27).
// All 9 connections in one place with real brand icons, status
// and last activity. Clicking a card opens that connection's
// setup panel right here (?setup=…) — Settings no longer lists
// connections (Angkon 2026-12-27: one place, no duplication).
// Mobile: 2-column grid.
"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { cn } from "@/lib/utils";
import {
  CONNECTION_CARDS,
  emptyStatuses,
  isConnectionSetup,
  settingsHref,
  type ConnectionState,
  type ConnectionStatus,
} from "./logic";
import { ConnectionIcon } from "./icons";
import { WhatsAppConfig } from "@/components/settings/whatsapp-config";
import { WooCommerceSettingsPanel } from "@/features/woocommerce-sync/settings-panel";
import { FacebookSettingsPanel } from "@/features/facebook-channel/settings-panel";
import { InstagramSettingsPanel } from "@/features/instagram-channel/settings-panel";
import { TikTokSettingsPanel } from "@/features/tiktok-channel/settings-panel";
import { WebsiteSettingsPanel } from "@/features/website-chat/settings-panel";
import { EmailSettingsPanel } from "@/features/email-inbox/settings-panel";
import { MobileAppSettingsPanel } from "@/features/pwa-push/settings-panel";
import { AiSalesAgentSettingsPanel } from "@/features/ai-sales-agent/settings-panel";

/** Setup panels keyed by the old Settings tab id (?setup=…). */
const SETUP_PANELS: Record<string, React.ReactNode> = {
  whatsapp: <WhatsAppConfig />,
  facebook: <FacebookSettingsPanel />,
  instagram: <InstagramSettingsPanel />,
  tiktok: <TikTokSettingsPanel />,
  website: <WebsiteSettingsPanel />,
  email: <EmailSettingsPanel />,
  woocommerce: <WooCommerceSettingsPanel />,
  "ai-agent": <AiSalesAgentSettingsPanel />,
  mobile: <MobileAppSettingsPanel />,
};

const STATE_DOT: Record<ConnectionState, string> = {
  connected: "bg-emerald-500",
  disabled: "bg-amber-500",
  "not-connected": "bg-zinc-400 dark:bg-zinc-600",
};

const STATE_TEXT: Record<ConnectionState, string> = {
  connected: "text-emerald-600 dark:text-emerald-400",
  disabled: "text-amber-600 dark:text-amber-400",
  "not-connected": "text-muted-foreground",
};

export function ConnectionsPage() {
  const t = useTranslations("Connections");
  const searchParams = useSearchParams();
  const setup = searchParams.get("setup");
  const locale = useLocale();
  const [statuses, setStatuses] = useState<ConnectionStatus[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/connections", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled) return;
        setStatuses(
          Array.isArray(data?.connections)
            ? (data.connections as ConnectionStatus[])
            : emptyStatuses(),
        );
      })
      .catch(() => {
        if (!cancelled) setStatuses(emptyStatuses());
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (isConnectionSetup(setup)) {
    const card = CONNECTION_CARDS.find((c) => c.settingsTab === setup);
    return (
      <div className="mx-auto w-full max-w-5xl p-4 sm:p-6">
        <Link
          href="/connections"
          className="inline-flex items-center gap-1 text-sm font-medium text-muted-foreground transition hover:text-foreground"
        >
          <ChevronLeft className="h-4 w-4" />
          {t("back")}
        </Link>
        <div className="mt-3 flex items-center gap-3">
          {card ? <ConnectionIcon id={card.id} /> : null}
          <h1 className="text-xl font-semibold">
            {card ? t(`names.${card.id}`) : t("title")}
          </h1>
        </div>
        <div className="mt-5 min-w-0">{SETUP_PANELS[setup as string]}</div>
      </div>
    );
  }

  const byId = new Map((statuses ?? []).map((s) => [s.id, s]));
  const connectedCount = (statuses ?? []).filter(
    (s) => s.state === "connected",
  ).length;

  return (
    <div className="mx-auto w-full max-w-5xl p-4 sm:p-6">
      <h1 className="text-xl font-semibold">{t("title")}</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {statuses
          ? t("summary", {
              connected: connectedCount,
              total: CONNECTION_CARDS.length,
            })
          : t("subtitle")}
      </p>

      <div className="mt-5 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
        {CONNECTION_CARDS.map((card) => {
          const status = byId.get(card.id);
          const state: ConnectionState = status?.state ?? "not-connected";
          const last = status?.lastActivityAt
            ? new Date(status.lastActivityAt)
            : null;
          return (
            <Link
              key={card.id}
              href={settingsHref(card)}
              className="group flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 transition hover:border-primary/50 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <div className="flex items-start justify-between">
                <ConnectionIcon id={card.id} />
                <ChevronRight className="h-4 w-4 text-muted-foreground transition group-hover:translate-x-0.5" />
              </div>
              <div className="min-w-0">
                <p className="truncate font-medium">{t(`names.${card.id}`)}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {status?.detail && card.id !== "ai-agent" && card.id !== "notifications"
                    ? status.detail
                    : t(`descriptions.${card.id}`)}
                </p>
              </div>
              <div className="mt-auto space-y-1">
                <p
                  className={cn(
                    "flex items-center gap-1.5 text-xs font-medium",
                    STATE_TEXT[state],
                  )}
                >
                  <span
                    aria-hidden
                    className={cn("h-2 w-2 rounded-full", STATE_DOT[state])}
                  />
                  {statuses ? t(`states.${state}`) : t("loading")}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {card.id === "notifications" && status?.detail
                    ? t("devices", { count: Number(status.detail) })
                    : last && !Number.isNaN(last.getTime())
                      ? t("lastActivity", {
                          date: last.toLocaleDateString(locale, {
                            day: "numeric",
                            month: "short",
                            year: "numeric",
                          }),
                        })
                      : t("noActivity")}
                </p>
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
