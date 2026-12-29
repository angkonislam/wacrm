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
  Mail,
  MessageSquare,
  MessagesSquare,
  Music2,
  RefreshCw,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { ConversationBulkBar, SelectableRow, useConversationSelection } from "@/features/conversation-actions/components"; // [CUSTOM EDIT]
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { Loader2, Send } from "lucide-react";
import { AttachmentList, AttachPicker, StagedAttachments, type ChannelAttachment } from "@/features/attachments/components";
import { ThreadSkeleton } from "@/features/speed-ux/loading-skeleton";
import { ConversationListSkeleton } from "@/features/speed-ux/loading-skeleton"; // [CUSTOM EDIT] QA skeleton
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

interface OmniMessage {
  id: string;
  direction: "inbound" | "outbound";
  content_text: string | null;
  attachments?: unknown;
  status: string;
  error_detail?: string | null; // [CUSTOM EDIT] Meta rejection reason (103)
  created_at: string;
}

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
  // [CUSTOM EDIT] Audit fix: reply directly from unified Inbox.
  const [messages, setMessages] = useState<OmniMessage[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [reply, setReply] = useState("");
  const [staged, setStaged] = useState<ChannelAttachment[]>([]);
  const [busy, setBusy] = useState(false);

  const openThread = useCallback(async (row: OmniConversation) => {
    setSelected(row);
    setReply("");
    setStaged([]);
    setMessages([]);
    if (row.channel === "whatsapp") return;
    setMessagesLoading(true);
    try {
      const res = await fetch(`/api/${row.channel}/conversations?conversationId=${row.id}`);
      if (res.ok) {
        const data = await res.json();
        setMessages(data.messages ?? []);
      }
    } finally {
      setMessagesLoading(false);
    }
  }, []);

  const sendReply = async () => {
    if (!selected || busy || (!reply.trim() && !staged.length)) return;
    setBusy(true);
    try {
      const res = selected.channel === "whatsapp"
        ? await fetch("/api/whatsapp/send", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ conversation_id: selected.id, message_type: "text", content_text: reply }),
          })
        : await fetch(`/api/${selected.channel}/reply`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ conversationId: selected.id, text: reply, attachments: staged }),
          });
      if (!res.ok) {
        // [CUSTOM EDIT] Show the provider's actual reason.
        const data = await res.json().catch(() => ({}));
        toast.error(data.detail ? `${t("sendFailed")}: ${data.detail}` : t("sendFailed"));
        if (selected.channel !== "whatsapp") await openThread(selected);
        return;
      }
      setReply("");
      setStaged([]);
      toast.success(t("sent"));
      await openThread(selected);
      await load();
    } finally {
      setBusy(false);
    }
  };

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
<ConversationBulkBar items={[...convSel.selected].map((key) => { const [channel, ...rest] = key.split(":"); return { id: rest.join(":"), channel: channel as OmniChannel }; })} archivedView={archivedView} onToggleArchivedView={() => { setArchivedView((v) => !v); convSel.clear(); setSelected(null); setMessages([]); }} onDone={() => void load()} onClear={convSel.clear} selectMode={convSel.selectMode} onToggleSelectMode={convSel.toggleSelectMode} />
{loading && <ConversationListSkeleton />}
          {!loading && visible.length === 0 && (
            <p className="text-sm text-muted-foreground">{archivedView ? t("noArchivedConversations") : t("noConversations")}</p>
          )}
          {visible.map((row) => {
            const meta = CHANNEL_META[row.channel];
            const Icon = meta.icon;
            return (
              <SelectableRow key={`${row.channel}-${row.id}`} checked={convSel.selected.has(`${row.channel}:${row.id}`)} onToggle={() => convSel.toggle(`${row.channel}:${row.id}`)} label="Select conversation" selectMode={convSel.selectMode}>
              <button
                key={`${row.channel}-${row.id}`}
                type="button"
                onClick={() => void openThread(row)}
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
        <div className="flex min-h-0 flex-1 flex-col gap-3 p-4">
          {selected ? (
            <>
              {selected.subject && <p className="font-medium">{selected.subject}</p>}
              <div className="min-h-0 flex-1 space-y-2 overflow-y-auto">
                {messagesLoading && <ThreadSkeleton />}
                {!messagesLoading && selected.channel === "whatsapp" && selected.lastMessageText && (
                  <p className="max-w-[85%] whitespace-pre-wrap rounded-3xl bg-muted px-3 py-2 text-sm sm:max-w-[75%]">
                    {selected.lastMessageText}
                  </p>
                )}
                {messages.map((m) => {
                  const mine = m.direction === "outbound";
                  return (
                    <div key={m.id} className={cn("flex", mine ? "justify-end" : "justify-start")}>
                      <div className={cn("max-w-[85%] rounded-3xl px-3 py-2 text-sm sm:max-w-[75%]", mine ? "bg-primary text-primary-foreground" : "bg-muted")}>
                        {m.content_text && <p className="whitespace-pre-wrap break-words">{m.content_text}</p>}
                        <AttachmentList value={m.attachments} />
                        <p className={cn("mt-1 text-[10px] opacity-60", mine && "text-right")}>
                          {new Date(m.created_at).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" })}
                          {m.status === "failed" ? ` · ${t("failed")}` : ""}
                        </p>
                        {m.status === "failed" && m.error_detail && (
                          <p className="mt-0.5 break-words text-[10px] opacity-80">{m.error_detail}</p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="space-y-2">
                <StagedAttachments value={staged} onChange={setStaged} />
                <div className="flex items-end gap-2">
                  <Input
                    value={reply}
                    onChange={(e) => setReply(e.target.value)}
                    placeholder={t("replyPlaceholder")}
                    disabled={busy}
                    className="min-w-0 flex-1"
                    onKeyDown={(e) => { if (e.key === "Enter") void sendReply(); }}
                  />
                  {selected.channel !== "whatsapp" && (
                    <AttachPicker value={staged} onChange={setStaged} disabled={busy} voice={selected.channel !== "email"} />
                  )}
                  <Button onClick={() => void sendReply()} disabled={busy || (!reply.trim() && !staged.length)}>
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                    {t("send")}
                  </Button>
                </div>
                <Button variant="ghost" size="sm" render={<Link href={omniHref(selected)} />}>
                  {t("conversations")} →
                </Button>
              </div>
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
