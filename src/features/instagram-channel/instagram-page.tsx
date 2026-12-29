// [CUSTOM — Angkon's fork] Phase 2 #2: Instagram inbox page.
// Channel inbox (Instagram DMs, story replies/mentions and
// comment threads) with 24h-window aware reply box, plus
// comment-automation rule CRUD (different keyword per post/Reel).
// WhatsApp inbox stays untouched upstream.

"use client";

import { useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { Loader2, Plus, Send, Trash2 } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { isWithinReplyWindow } from "../facebook-channel/window";
// [CUSTOM EDIT] canned-responses "/" picker.
import { CannedPicker } from "@/features/canned-responses/picker";
// [CUSTOM EDIT] Attachments
import { AttachmentList, AttachPicker, StagedAttachments, type ChannelAttachment } from "@/features/attachments/components";
import { ConversationBulkBar, SelectableRow, useConversationSelection } from "@/features/conversation-actions/components"; // [CUSTOM EDIT] archive/delete/bulk
// [CUSTOM EDIT] Labels + team assign (Chatwoot-gap #2)
import { useLabels } from "@/features/labels-team-assign/use-labels";
import {
  LabelChips,
  LabelsAssignBar,
  LabelsFilterBar,
  labelsForConversation,
} from "@/features/labels-team-assign/components";
import {
  filterByLabelsAssign,
  type AssigneeFilter,
} from "@/features/labels-team-assign/logic";
// [CUSTOM EDIT] Reports CSAT manual "Ask rating" (Chatwoot-gap #4).
import { AskRatingButton } from "@/features/reports/ask-rating-button";
// [CUSTOM EDIT] AI Sales Agent (feature 6 of 8): draft/pause/resume.
import { AiDraftButton } from "@/features/ai-sales-agent/draft-button";
// [CUSTOM EDIT] Omni Inbox: customer details + deep link
import { ConversationDetails, type ContactJoin } from "@/features/omni-inbox/contact-details";
import { PanelShell, PanelBanner, PanelLeft, PanelCenter, PanelCenterHeader, PanelRight } from "@/features/omni-inbox/panel-shell";
import { ConversationListSkeleton, ThreadSkeleton } from "@/features/speed-ux/loading-skeleton"; // [CUSTOM EDIT] QA skeleton
import { useDeepLinkConversation } from "@/features/omni-inbox/use-deep-link";


interface Conversation {
  id: string;
  external_user_id: string;
  display_name: string | null;
  avatar_url?: string | null; // [CUSTOM EDIT] Meta profile (103)
  external_username?: string | null;
  source_kind?: string | null;
  last_message_text: string | null;
  last_message_at: string | null;
  last_customer_message_at: string | null;
  unread_count: number;
  contact?: ContactJoin;
}
interface Message {
  id: string;
  direction: "inbound" | "outbound";
  sender_type: string;
  content_text: string | null;
  attachments?: unknown;
  source: string;
  status: string;
  error_detail?: string | null; // [CUSTOM EDIT] Meta rejection reason (103)
  created_at: string;
}
interface Rule {
  id: string;
  keyword: string;
  post_id: string | null;
  dm_reply_text: string;
  public_reply_text: string | null;
  enabled: boolean;
  campaign_tag?: string | null; // [CUSTOM EDIT] Ad Attribution
}

export function InstagramPage() {
  const t = useTranslations("Instagram");
  const tAttr = useTranslations("Attribution"); // [CUSTOM EDIT] Ad Attribution
  const locale = useLocale();
  const { canManageMembers } = useAuth();
  const [pendingMigration, setPendingMigration] = useState(false);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [listLoading, setListLoading] = useState(true); // [CUSTOM EDIT] QA: no false empty
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [panelSearch, setPanelSearch] = useState("");
  const convSel = useConversationSelection(); // [CUSTOM EDIT]
  const [archivedView, setArchivedView] = useState(false);
  // [CUSTOM EDIT] Labels + team assign (Chatwoot-gap #2)
  const labelsState = useLabels("instagram");
  const [selectedLabelIds, setSelectedLabelIds] = useState<string[]>([]);
  const [assigneeFilter, setAssigneeFilter] = useState<AssigneeFilter>("all");
  const labelVisibleConversations = filterByLabelsAssign(
    conversations,
    (c) => c.id,
    (c) => labelsState.assignments[c.id] ?? null,
    labelsState.linksByConversation,
    {
      labelIds: selectedLabelIds,
      assignee: assigneeFilter,
      currentUserId: labelsState.currentUserId,
    },
  );
  const visibleConversations = labelVisibleConversations.filter((c) =>
    !panelSearch.trim() ||
    `${c.display_name ?? ""} ${c.last_message_text ?? ""}`.toLowerCase().includes(panelSearch.trim().toLowerCase()),
  );
  const [selected, setSelected] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [reply, setReply] = useState("");
  const [staged, setStaged] = useState<ChannelAttachment[]>([]); // [CUSTOM EDIT] Attachments
  const [busy, setBusy] = useState(false);
  const [rules, setRules] = useState<Rule[]>([]);
  const [ruleForm, setRuleForm] = useState({
    keyword: "",
    postId: "",
    dmReplyText: "",
    publicReplyText: "",
    campaignTag: "", // [CUSTOM EDIT] Ad Attribution
  });

  const loadConversations = useCallback(async () => {
    try {
    const res = await fetch(`/api/instagram/conversations${archivedView ? "?archived=1" : ""}`);
    if (!res.ok) return;
    const data = await res.json();
    setPendingMigration(Boolean(data.pendingMigration));
    setConversations(data.conversations ?? []);
      } finally {
      setListLoading(false);
    }
  }, [archivedView]);
  const loadRules = useCallback(async () => {
    const res = await fetch("/api/instagram/rules");
    if (!res.ok) return;
    const data = await res.json();
    setRules(data.rules ?? []);
  }, []);

  useEffect(() => {
    void loadConversations();
    void loadRules();
  }, [loadConversations, loadRules]);

  const openConversation = async (conversation: Conversation) => {
    setSelected(conversation);
    setMessages([]);
    setMessagesLoading(true);
    try {
    const res = await fetch(
      `/api/instagram/conversations?conversationId=${conversation.id}`,
    );
    if (res.ok) {
      const data = await res.json();
      setMessages(data.messages ?? []);
      void loadConversations();
    }
    } finally {
      setMessagesLoading(false);
    }
  };

  // [CUSTOM EDIT] Omni Inbox deep link (?c=<id>)
  useDeepLinkConversation(conversations, openConversation);

  const sendReply = async () => {
    if (!selected || (!reply.trim() && !staged.length)) return;
    setBusy(true);
    try {
      const res = await fetch("/api/instagram/reply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId: selected.id, text: reply, attachments: staged }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        // [CUSTOM EDIT] Show Meta's actual rejection reason.
        toast.error(
          data.error === "outside_24h_window"
            ? t("outsideWindow")
            : data.detail
              ? `${t("sendFailed")}: ${data.detail}`
              : t("sendFailed"),
        );
        await openConversation(selected);
        return;
      }
      setReply("");
      setStaged([]);
      await openConversation(selected);
    } finally {
      setBusy(false);
    }
  };

  const addRule = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/instagram/rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(ruleForm),
      });
      if (!res.ok) throw new Error(String(res.status));
      setRuleForm({ keyword: "", postId: "", dmReplyText: "", publicReplyText: "", campaignTag: "" });
      toast.success(t("saved"));
      await loadRules();
    } catch {
      toast.error(t("saveFailed"));
    } finally {
      setBusy(false);
    }
  };

  const toggleRule = async (rule: Rule, enabled: boolean) => {
    await fetch("/api/instagram/rules", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: rule.id,
        keyword: rule.keyword,
        postId: rule.post_id ?? "",
        dmReplyText: rule.dm_reply_text,
        publicReplyText: rule.public_reply_text ?? "",
        campaignTag: rule.campaign_tag ?? "", // [CUSTOM EDIT] Ad Attribution
        enabled,
      }),
    });
    await loadRules();
  };

  const deleteRule = async (rule: Rule) => {
    await fetch(`/api/instagram/rules?id=${rule.id}`, { method: "DELETE" });
    await loadRules();
  };

  const withinWindow = selected
    ? isWithinReplyWindow(selected.last_customer_message_at)
    : false;

  return (
    <PanelShell banner={pendingMigration ? <PanelBanner>{t("pendingMigration")}</PanelBanner> : undefined}>
<PanelLeft search={panelSearch} onSearch={setPanelSearch} searchPlaceholder={t("searchPlaceholder")}>
<div className="space-y-1">
            {/* [CUSTOM EDIT] Labels + team assign filters */}
            <LabelsFilterBar
              state={labelsState}
              selectedLabelIds={selectedLabelIds}
              onLabelIdsChange={setSelectedLabelIds}
              assignee={assigneeFilter}
              onAssigneeChange={setAssigneeFilter}
            />
            {/* [CUSTOM EDIT] bulk actions */}
            <ConversationBulkBar items={[...convSel.selected].map((id) => ({ id, channel: "instagram" as const }))} archivedView={archivedView} onToggleArchivedView={() => { setArchivedView((v) => !v); convSel.clear(); }} onDone={() => void loadConversations()} onClear={convSel.clear} selectMode={convSel.selectMode} onToggleSelectMode={convSel.toggleSelectMode} />
            {listLoading && <ConversationListSkeleton />}
            {!listLoading && visibleConversations.length === 0 && (
              <p className="text-sm text-muted-foreground">{archivedView ? t("noArchivedConversations") : t("noConversations")}</p>
            )}
            {visibleConversations.map((conversation) => (
              <SelectableRow key={conversation.id} checked={convSel.selected.has(conversation.id)} onToggle={() => convSel.toggle(conversation.id)} label="Select conversation" selectMode={convSel.selectMode}>
              <button
                key={conversation.id}
                onClick={() => void openConversation(conversation)}
                className={cn(
                  "w-full rounded-md px-3 py-2 text-left hover:bg-muted",
                  selected?.id === conversation.id && "bg-muted",
                )}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-2">
                    {conversation.avatar_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={conversation.avatar_url} alt="" className="h-7 w-7 shrink-0 rounded-full object-cover" />
                    ) : null}
                    <span className="truncate font-medium">
                      {conversation.display_name ?? (Array.isArray(conversation.contact) ? conversation.contact[0]?.name : conversation.contact?.name) ?? conversation.external_user_id}
                    </span>
                    {conversation.source_kind === "comment" && (
                      <Badge variant="secondary" className="shrink-0">{t("commentBadge")}</Badge>
                    )}
                  </span>
                  {conversation.unread_count > 0 && (
                    <Badge>{conversation.unread_count}</Badge>
                  )}
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  {conversation.last_message_text ?? ""}
                </span>
                {/* [CUSTOM EDIT] Labels + team assign chips */}
                <LabelChips
                  labels={labelsForConversation(labelsState, conversation.id)}
                  className="mt-1"
                />
                {conversation.last_message_at && (
                  <span className="block text-xs text-muted-foreground">
                    {new Date(conversation.last_message_at).toLocaleString(locale)}
                  </span>
                )}
              </button>
            </SelectableRow>
            ))}
          </div>
        </PanelLeft>

        <PanelCenter empty={!selected} emptyTitle={t("selectConversation")}>
<PanelCenterHeader>
            <h2 className="truncate text-sm font-semibold">
              {selected
                ? (selected.display_name ?? (Array.isArray(selected.contact) ? selected.contact[0]?.name : selected.contact?.name) ?? selected.external_user_id)
                : t("selectConversation")}
            </h2>
            {selected && (
              <p className="truncate text-xs text-muted-foreground">
                {selected.source_kind === "comment"
                  ? t("commentThread")
                  : withinWindow ? t("withinWindow") : t("outsideWindow")}
              </p>
            )}
            {selected && <ConversationDetails contact={selected.contact} />}
          </PanelCenterHeader>
          <div className="flex min-h-0 flex-1 flex-col space-y-3 p-4">
            {/* [CUSTOM EDIT] Labels + team assign (Chatwoot-gap #2) */}
            {selected && (
              <LabelsAssignBar
                state={labelsState}
                conversationId={selected.id}
              />
            )}
            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
              {messages.map((message, idx) => {
                const mine = message.direction === "outbound";
                const grouped =
                  messages[idx - 1]?.direction === message.direction;
                return (
                  <div
                    key={message.id}
                    className={cn(
                      "flex w-full",
                      mine ? "justify-end" : "justify-start",
                      grouped ? "mt-0.5" : "mt-3",
                    )}
                  >
                    <div
                      className={cn(
                        "max-w-[85%] px-3.5 py-2.5 text-sm shadow-sm sm:max-w-[75%]",
                        mine
                          ? "rounded-3xl rounded-br-md bg-primary text-primary-foreground"
                          : "rounded-3xl rounded-bl-md bg-muted",
                      )}
                    >
                      {message.content_text ? (
                        <p className="whitespace-pre-wrap break-words">
                          {message.content_text}
                        </p>
                      ) : null}
                      <AttachmentList value={message.attachments} />
                      <p
                        title={message.source}
                        className={cn(
                          "mt-1 text-[10px] opacity-60",
                          mine && "text-right",
                        )}
                      >
                        {new Date(message.created_at).toLocaleTimeString(
                          locale,
                          { hour: "numeric", minute: "2-digit" },
                        )}
                        {message.status === "failed"
                          ? ` · ${t("failed")}`
                          : ""}
                      </p>
                      {message.status === "failed" && message.error_detail && (
                        <p className="mt-0.5 break-words text-[10px] opacity-80">
                          {message.error_detail}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
              {selected && messagesLoading && <ThreadSkeleton />}
              {selected && !messagesLoading && messages.length === 0 && (
                <p className="text-sm text-muted-foreground">{t("noMessages")}</p>
              )}
            </div>
            {selected && (
              <div className="space-y-2">
                {/* [CUSTOM EDIT] AI Sales Agent draft control */}
                <AiDraftButton
                  channel="instagram"
                  conversationId={selected.id}
                  onInsert={setReply}
                />
              <StagedAttachments value={staged} onChange={setStaged} />
              <div className="flex items-end gap-2">
                {/* [CUSTOM EDIT] canned-responses "/" picker */}
                <div className="relative min-w-0 flex-1">
                  <CannedPicker value={reply} onInsert={setReply} />
                <Input
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                  placeholder={t("replyPlaceholder")}
                  disabled={busy || (selected.source_kind !== "comment" && !withinWindow)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void sendReply();
                  }}
                />
                </div>
                {/* [CUSTOM EDIT] CSAT ask rating */}
                <AttachPicker value={staged} onChange={setStaged} disabled={busy || selected.source_kind === "comment" || !withinWindow} />
                <AskRatingButton channel="instagram" conversationId={selected.id} onMessage={setReply} />
                <Button
                  onClick={() => void sendReply()}
                  disabled={busy || (selected.source_kind !== "comment" && !withinWindow) || (!reply.trim() && !staged.length)}
                >
                  {busy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                  {t("send")}
                </Button>
              </div>
              </div>
            )}
          </div>
        </PanelCenter>

        <PanelRight>
<div className="space-y-1">
            <h2 className="truncate text-sm font-semibold">{t("rulesTitle")}</h2>
          <p className="text-xs leading-relaxed text-muted-foreground">{t("rulesHelp")}</p>
            {selected && (
              <div className="border-t pt-3">
                <p className="mb-1 truncate font-medium">{selected.display_name ?? (Array.isArray(selected.contact) ? selected.contact[0]?.name : selected.contact?.name) ?? selected.external_user_id}</p>
                <ConversationDetails contact={selected.contact} />
              </div>
            )}
          </div>
        <div className="space-y-4">
          {rules.map((rule) => (
            <div
              key={rule.id}
              className="flex flex-wrap items-center gap-3 rounded-md border p-3"
            >
              <Badge>{rule.keyword}</Badge>
              {rule.campaign_tag && (
                <Badge variant="outline">{rule.campaign_tag}</Badge>
              )}
              <span className="text-xs text-muted-foreground">
                {rule.post_id ? `${t("postId")}: ${rule.post_id}` : t("anyPost")}
              </span>
              <span className="min-w-0 flex-1 truncate text-sm">
                {rule.dm_reply_text}
              </span>
              <Switch
                checked={rule.enabled}
                disabled={!canManageMembers}
                onCheckedChange={(checked) => void toggleRule(rule, checked)}
              />
              {canManageMembers && (
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => void deleteRule(rule)}
                  aria-label={t("delete")}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              )}
            </div>
          ))}
          {rules.length === 0 && (
            <p className="text-sm text-muted-foreground">{t("noRules")}</p>
          )}
          {canManageMembers && (
            <div className="grid gap-3 border-t pt-4">
              <div className="space-y-1.5">
                <Label htmlFor="rule-keyword">{t("keyword")}</Label>
                <Input
                  id="rule-keyword"
                  value={ruleForm.keyword}
                  onChange={(e) =>
                    setRuleForm({ ...ruleForm, keyword: e.target.value })
                  }
                  placeholder="ORDER"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rule-post">{t("postIdOptional")}</Label>
                <Input
                  id="rule-post"
                  value={ruleForm.postId}
                  onChange={(e) =>
                    setRuleForm({ ...ruleForm, postId: e.target.value })
                  }
                  placeholder="1234567890_987654321"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rule-dm">{t("dmReply")}</Label>
                <Textarea
                  id="rule-dm"
                  value={ruleForm.dmReplyText}
                  onChange={(e) =>
                    setRuleForm({ ...ruleForm, dmReplyText: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rule-public">{t("publicReplyOptional")}</Label>
                <Textarea
                  id="rule-public"
                  value={ruleForm.publicReplyText}
                  onChange={(e) =>
                    setRuleForm({ ...ruleForm, publicReplyText: e.target.value })
                  }
                />
              </div>
              {/* [CUSTOM EDIT] Ad Attribution campaign tag */}
              <div className="space-y-1.5">
                <Label htmlFor="rule-campaign">{tAttr("ruleCampaign")}</Label>
                <Input
                  id="rule-campaign"
                  value={ruleForm.campaignTag}
                  onChange={(e) =>
                    setRuleForm({ ...ruleForm, campaignTag: e.target.value })
                  }
                  placeholder={tAttr("campaignPlaceholder")}
                />
                <p className="text-xs text-muted-foreground">
                  {tAttr("ruleCampaignHint")}
                </p>
              </div>
              <Button
                className="w-full disabled:opacity-40 disabled:saturate-50"
                disabled={busy || !ruleForm.keyword.trim() || !ruleForm.dmReplyText.trim()}
                onClick={() => void addRule()}
              >
                <Plus className="h-4 w-4" /> {t("addRule")}
              </Button>
            </div>
          )}
        </div>
        </PanelRight>
    </PanelShell>
  );
}
