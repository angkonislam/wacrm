// [CUSTOM — Angkon's fork] Omni Inbox page: all platform chats
// in one latest-first list. Clicking a row opens that channel's
// own panel (deep-linked); separate panels stay as they are.

"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import {
  Camera,
  Globe,
  Inbox,
  Loader2,
  Mail,
  MessageSquare,
  MessagesSquare,
  Music2,
  RefreshCw,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  filterOmni,
  omniHref,
  omniUnreadTotal,
  OMNI_CHANNELS,
  type OmniChannel,
  type OmniConversation,
} from "./logic";

const CHANNEL_META: Record<
  OmniChannel,
  { icon: typeof MessageSquare; className: string }
> = {
  whatsapp: { icon: MessageSquare, className: "bg-green-500/15 text-green-600" },
  facebook: { icon: MessagesSquare, className: "bg-blue-500/15 text-blue-600" },
  instagram: { icon: Camera, className: "bg-pink-500/15 text-pink-600" },
  tiktok: { icon: Music2, className: "bg-foreground/10 text-foreground" },
  website: { icon: Globe, className: "bg-emerald-500/15 text-emerald-700" },
  email: { icon: Mail, className: "bg-amber-500/15 text-amber-600" },
};

export function OmniPage() {
  const t = useTranslations("Omni");
  const locale = useLocale();
  const [rows, setRows] = useState<OmniConversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [channel, setChannel] = useState<OmniChannel | "all">("all");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<OmniConversation | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/omni/conversations");
    if (res.ok) {
      const data = await res.json();
      setRows(data.conversations ?? []);
    }
    setLoading(false);
  }, []);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/omni/conversations")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled) return;
        setRows(data?.conversations ?? []);
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const visible = filterOmni(rows, channel, query);
  const unread = omniUnreadTotal(rows);

  return (
    <div className="space-y-4 p-4">
      <h1 className="flex flex-wrap items-center gap-2 text-2xl font-bold tracking-tight">
        <Inbox className="h-6 w-6" /> {t("pageTitle")}
        {unread > 0 && <Badge>{t("unread", { count: unread })}</Badge>}
        <Button
          variant="ghost"
          size="icon"
          className="ml-auto"
          onClick={() => void load()}
          aria-label={t("refresh")}
        >
          <RefreshCw className="h-4 w-4" />
        </Button>
      </h1>
      <p className="text-sm text-muted-foreground">{t("help")}</p>

      <div className="flex flex-wrap items-center gap-2">
        {(["all", ...OMNI_CHANNELS] as const).map((c) => (
          <Button
            key={c}
            size="sm"
            variant={channel === c ? "default" : "outline"}
            onClick={() => setChannel(c)}
          >
            {t(c)}
          </Button>
        ))}
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("searchPlaceholder")}
          className="min-w-40 flex-1 sm:max-w-xs"
        />
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[340px_minmax(0,1fr)] xl:grid-cols-[360px_minmax(0,1fr)_340px]">
      <Card className="flex max-h-[75vh] flex-col lg:sticky lg:top-4 lg:max-h-[calc(100vh-220px)]">
        <CardHeader>
          <CardTitle>{t("conversations")}</CardTitle>
          <CardDescription>{t("conversationsHelp")}</CardDescription>
        </CardHeader>
        <CardContent className="min-h-0 flex-1 space-y-1 overflow-y-auto">
          {loading && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> {t("loading")}
            </p>
          )}
          {!loading && visible.length === 0 && (
            <p className="text-sm text-muted-foreground">{t("noConversations")}</p>
          )}
          {visible.map((row) => {
            const meta = CHANNEL_META[row.channel];
            const Icon = meta.icon;
            return (
              <button
                key={`${row.channel}-${row.id}`}
                type="button"
                onClick={() => setSelected(row)}
                className={cn(
                  "flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left hover:bg-muted",
                  selected?.id === row.id && selected?.channel === row.channel && "bg-muted",
                )}
              >
                <span
                  className={cn(
                    "flex h-9 w-9 shrink-0 items-center justify-center rounded-full",
                    meta.className,
                  )}
                  title={t(row.channel)}
                >
                  <Icon className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="truncate font-medium">{row.displayName}</span>
                    <Badge variant="secondary" className="shrink-0">
                      {t(row.channel)}
                    </Badge>
                    {row.unreadCount > 0 && (
                      <Badge className="shrink-0">{row.unreadCount}</Badge>
                    )}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {row.subject ?? row.lastMessageText ?? ""}
                    {row.phone ? ` · ${row.phone}` : ""}
                  </span>
                </span>
                {row.lastMessageAt && (
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {new Date(row.lastMessageAt).toLocaleString(locale)}
                  </span>
                )}
              </button>
            );
          })}
        </CardContent>
      </Card>

      <Card className="flex min-h-[50vh] flex-col lg:sticky lg:top-4 lg:max-h-[calc(100vh-220px)]">
        <CardHeader>
          <CardTitle>{selected ? selected.displayName : t("selectChat")}</CardTitle>
          {selected && <CardDescription>{t(selected.channel)}</CardDescription>}
        </CardHeader>
        <CardContent className="min-h-0 flex-1 space-y-3 overflow-y-auto">
          {selected ? (
            <>
              {selected.subject && <p className="font-medium">{selected.subject}</p>}
              <p className="whitespace-pre-wrap rounded-lg bg-muted px-3 py-2 text-sm">
                {selected.lastMessageText ?? ""}
              </p>
              {selected.lastMessageAt && (
                <p className="text-xs text-muted-foreground">
                  {new Date(selected.lastMessageAt).toLocaleString(locale)}
                </p>
              )}
              <Button render={<Link href={omniHref(selected)} />}>
                {t("conversations")} →
              </Button>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">{t("help")}</p>
          )}
        </CardContent>
      </Card>

      <Card className="flex max-h-[75vh] flex-col lg:col-span-2 xl:col-span-1 lg:max-h-[calc(100vh-220px)]">
        <CardHeader>
          <CardTitle>{t("details")}</CardTitle>
        </CardHeader>
        <CardContent className="min-h-0 flex-1 space-y-2 overflow-y-auto text-sm">
          {selected ? (
            <>
              <p className="font-medium">{selected.displayName}</p>
              <Badge variant="secondary">{t(selected.channel)}</Badge>
              {selected.phone && <p>{selected.phone}</p>}
              {selected.email && <p className="break-all">{selected.email}</p>}
              {selected.pageUrl && <p className="break-all text-muted-foreground">{selected.pageUrl}</p>}
              {selected.unreadCount > 0 && <Badge>{t("unread", { count: selected.unreadCount })}</Badge>}
            </>
          ) : (
            <p className="text-muted-foreground">{t("selectChat")}</p>
          )}
        </CardContent>
      </Card>
      </div>
    </div>
  );
}
