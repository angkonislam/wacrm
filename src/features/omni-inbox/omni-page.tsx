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
  Loader2,
  Mail,
  MessageSquare,
  MessagesSquare,
  Music2,
  RefreshCw,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { ConversationBulkBar, SelectableRow, useConversationSelection } from "@/features/conversation-actions/components"; // [CUSTOM EDIT]
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PanelShell, PanelLeft, PanelCenter, PanelCenterHeader, PanelRight, PanelRightEmpty } from "./panel-shell";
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
  const convSel = useConversationSelection(); // [CUSTOM EDIT]
  const [archivedView, setArchivedView] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/omni/conversations${archivedView ? "?archived=1" : ""}`);
    if (res.ok) {
      const data = await res.json();
      setRows(data.conversations ?? []);
    }
    setLoading(false);
  }, [archivedView]);
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/omni/conversations${archivedView ? "?archived=1" : ""}`)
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
  }, [archivedView]);

  const visible = filterOmni(rows, channel, query);
  const unread = omniUnreadTotal(rows);

  return (
    <PanelShell>
      <PanelLeft
        search={query}
        onSearch={setQuery}
        searchPlaceholder={t("searchPlaceholder")}
        headerExtra={
          <div className="flex flex-wrap items-center gap-1">
            {unread > 0 && <Badge>{t("unread", { count: unread })}</Badge>}
            {(["all", ...OMNI_CHANNELS] as const).map((c) => (
              <Button key={c} size="sm" variant={channel === c ? "default" : "outline"} onClick={() => setChannel(c)}>
                {t(c)}
              </Button>
            ))}
            <Button variant="ghost" size="icon" className="ml-auto" onClick={() => void load()} aria-label={t("refresh")}>
              <RefreshCw className="h-4 w-4" />
            </Button>
          </div>
        }
      >
<ConversationBulkBar items={[...convSel.selected].map((key) => { const [channel, ...rest] = key.split(":"); return { id: rest.join(":"), channel: channel as OmniChannel }; })} archivedView={archivedView} onToggleArchivedView={() => { setArchivedView((v) => !v); convSel.clear(); }} onDone={() => void load()} onClear={convSel.clear} selectMode={convSel.selectMode} onToggleSelectMode={convSel.toggleSelectMode} />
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
              <SelectableRow key={`${row.channel}-${row.id}`} checked={convSel.selected.has(`${row.channel}:${row.id}`)} onToggle={() => convSel.toggle(`${row.channel}:${row.id}`)} label="Select conversation" selectMode={convSel.selectMode}>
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
              </SelectableRow>
            );
          })}
      </PanelLeft>
      <PanelCenter empty={!selected} emptyTitle={t("selectChat")}>
        <PanelCenterHeader>
          <h2 className="truncate text-sm font-semibold">{selected?.displayName}</h2>
          {selected && <p className="text-xs text-muted-foreground">{t(selected.channel)}</p>}
        </PanelCenterHeader>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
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
          ) : null}
        </div>
      </PanelCenter>
      <PanelRight>
        <h2 className="text-sm font-semibold">{t("details")}</h2>
        <div className="space-y-2 text-sm">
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
            <PanelRightEmpty>{t("selectChat")}</PanelRightEmpty>
          )}
        </div>
      </PanelRight>
    </PanelShell>
  );
}
