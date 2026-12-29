// [CUSTOM — Angkon's fork] Chatwoot-gap #5: Email inbox page.
// Thread list (sender + subject + snippet + unread) and thread
// view with subject header; reply box sends via the configured
// mailbox (SMTP or Resend) — blocked with an explanation until
// Settings → Email is configured + enabled. Viewer read-only.
// Canned "/" picker included like every other inbox.

'use client';

import { useCallback, useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Loader2, PenSquare, Send } from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
// [CUSTOM EDIT] Omni Inbox: customer details + deep link
import { ConversationDetails, type ContactJoin } from '@/features/omni-inbox/contact-details';
import { PanelShell, PanelBanner, PanelLeft, PanelCenter, PanelCenterHeader, PanelRight } from "@/features/omni-inbox/panel-shell";
import { ConversationListSkeleton, ThreadSkeleton } from "@/features/speed-ux/loading-skeleton"; // [CUSTOM EDIT] QA skeleton
import { useDeepLinkConversation } from '@/features/omni-inbox/use-deep-link';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
// [CUSTOM EDIT] canned-responses "/" picker.
import { CannedPicker } from '@/features/canned-responses/picker';
// [CUSTOM EDIT] Attachments
import { AttachmentList, AttachPicker, StagedAttachments, type ChannelAttachment } from '@/features/attachments/components';
import { ConversationBulkBar, SelectableRow, useConversationSelection } from "@/features/conversation-actions/components"; // [CUSTOM EDIT] archive/delete/bulk

interface Conversation {
  id: string;
  customer_email: string | null;
  subject: string | null;
  display_name: string | null;
  last_message_text: string | null;
  last_message_at: string | null;
  unread_count: number;
  contact_id: string | null;
  contact?: ContactJoin;
}
interface Message {
  id: string;
  direction: 'inbound' | 'outbound';
  sender_type: string;
  content_text: string | null;
  attachments?: unknown;
  source: string;
  subject: string | null;
  email_from: string | null;
  email_to: string | null;
  status: string;
  created_at: string;
}
interface Mailbox {
  enabled: boolean;
  replyReady: boolean;
  inboundReady: boolean;
}


// [CUSTOM EDIT] Messenger-style email body: quoted history
// collapsed behind a toggle, never code-like.
function EmailBody({ text }: { text: string }) {
  const [showQuoted, setShowQuoted] = useState(false);
  const lines = text.split('\n');
  const cut = lines.findIndex((l) =>
    /^>/.test(l) || /^On .+wrote:$/.test(l.trim()) ||
    /^-{2,}\s*(Original Message|Forwarded message)/i.test(l.trim()) ||
    /^From:\s.+/.test(l.trim()) && lines.some((x) => /^Sent:\s/.test(x.trim()))
  );
  const main = (cut > 0 ? lines.slice(0, cut) : lines).join('\n').trim();
  const quoted = cut > 0 ? lines.slice(cut).join('\n').trim() : '';
  return (
    <div>
      {main && <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{main}</p>}
      {quoted && (
        <>
          <button type="button" onClick={() => setShowQuoted(!showQuoted)}
            className="mt-1 text-[11px] underline opacity-70">
            {showQuoted ? 'Hide quoted text' : '··· Show quoted text'}
          </button>
          {showQuoted && (
            <p className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere] border-l-2 pl-2 text-xs opacity-70">{quoted}</p>
          )}
        </>
      )}
    </div>
  );
}

export function EmailPage() {
  const t = useTranslations('EmailInbox');
  const locale = useLocale();
  const { isViewer } = useAuth();
  const [pendingMigration, setPendingMigration] = useState(false);
  const [mailbox, setMailbox] = useState<Mailbox | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [listLoading, setListLoading] = useState(true); // [CUSTOM EDIT] QA: no false empty
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [panelSearch, setPanelSearch] = useState("");
  const convSel = useConversationSelection(); // [CUSTOM EDIT]
  const [archivedView, setArchivedView] = useState(false);
  const visibleConversations = conversations.filter((c) => !panelSearch.trim() || `${c.display_name ?? ""} ${c.customer_email ?? ""} ${c.subject ?? ""} ${c.last_message_text ?? ""}`.toLowerCase().includes(panelSearch.trim().toLowerCase()));
  const [selected, setSelected] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [reply, setReply] = useState('');
  const [staged, setStaged] = useState<ChannelAttachment[]>([]);
  const [composeStaged, setComposeStaged] = useState<ChannelAttachment[]>([]);
  const [busy, setBusy] = useState(false);
  // [CUSTOM EDIT] Compose new email (not only replies).
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeTo, setComposeTo] = useState('');
  const [composeSubject, setComposeSubject] = useState('');
  const [composeBody, setComposeBody] = useState('');
  const [composeBusy, setComposeBusy] = useState(false);
  const [contactHits, setContactHits] = useState<{ id: string; name: string | null; email: string }[]>([]);

  useEffect(() => {
    if (!composeOpen) return;
    const q = composeTo.trim();
    const timer = setTimeout(() => {
      void fetch(`/api/email/compose?q=${encodeURIComponent(q)}`)
        .then((r) => (r.ok ? r.json() : { contacts: [] }))
        .then((d) => setContactHits(d.contacts ?? []))
        .catch(() => setContactHits([]));
    }, 250);
    return () => clearTimeout(timer);
  }, [composeOpen, composeTo]);

  const sendCompose = async () => {
    setComposeBusy(true);
    try {
      const res = await fetch('/api/email/compose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to: composeTo, subject: composeSubject, text: composeBody, attachments: composeStaged }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; field?: string; reason?: string; conversationId?: string };
      if (!res.ok) {
        toast.error(
          data.error === 'mailbox_not_configured'
            ? t('mailboxNotConfigured')
            : data.error === 'invalid_fields'
              ? t(data.field === 'to' ? 'composeInvalidTo' : data.field === 'subject' ? 'composeInvalidSubject' : 'composeInvalidBody')
              : `${t('sendFailed')}${data.reason ? `: ${data.reason}` : ''}`
        );
        if (data.conversationId) await loadConversations();
        return;
      }
      toast.success(t('composeSent'));
      setComposeOpen(false);
      setComposeTo(''); setComposeSubject(''); setComposeBody(''); setComposeStaged([]);
      await loadConversations();
      if (data.conversationId) {
        const fresh = await fetch('/api/email/conversations').then((r) => r.json()).catch(() => null);
        const conv = fresh?.conversations?.find((c: Conversation) => c.id === data.conversationId);
        if (conv) await openConversation(conv);
      }
    } finally {
      setComposeBusy(false);
    }
  };

  const loadConversations = useCallback(async () => {
    try {
    const res = await fetch(`/api/email/conversations${archivedView ? '?archived=1' : ''}`);
    if (!res.ok) return;
    const data = await res.json();
    setPendingMigration(Boolean(data.pendingMigration));
    setMailbox(data.mailbox ?? null);
    setConversations(data.conversations ?? []);
      } finally {
      setListLoading(false);
    }
  }, [archivedView]);

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  const openConversation = async (conversation: Conversation) => {
    setSelected(conversation);
    setMessages([]);
    setMessagesLoading(true);
    try {
    const res = await fetch(
      `/api/email/conversations?conversationId=${conversation.id}`
    );
    if (res.ok) {
      const data = await res.json();
      setMessages(data.messages ?? []);
      setMailbox(data.mailbox ?? mailbox);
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
      const res = await fetch('/api/email/reply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId: selected.id, text: reply, attachments: staged }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
          reason?: string;
        };
        toast.error(
          data.error === 'mailbox_not_configured'
            ? t('mailboxNotConfigured')
            : `${t('sendFailed')}${data.reason ? `: ${data.reason}` : ''}`
        );
        await openConversation(selected);
        return;
      }
      setReply('');
      setStaged([]);
      toast.success(t('sent'));
      await openConversation(selected);
    } finally {
      setBusy(false);
    }
  };

  const replyBlocked = !mailbox?.replyReady;

  return (
    <PanelShell banner={pendingMigration ? <PanelBanner>{t('pendingMigration')}</PanelBanner> : mailbox && !mailbox.inboundReady ? <PanelBanner>{t('inboundNotConfigured')}</PanelBanner> : undefined}>

      <PanelLeft search={panelSearch} onSearch={setPanelSearch} searchPlaceholder={t('searchPlaceholder')} headerExtra={!isViewer ? (
        <Button className="w-full" onClick={() => setComposeOpen(true)}>
          <PenSquare className="h-4 w-4" /> {t('compose')}
        </Button>
      ) : undefined}>
<div className="space-y-1">
            {/* [CUSTOM EDIT] bulk actions */}
            <ConversationBulkBar items={[...convSel.selected].map((id) => ({ id, channel: "email" as const }))} archivedView={archivedView} onToggleArchivedView={() => { setArchivedView((v) => !v); convSel.clear(); }} onDone={() => void loadConversations()} onClear={convSel.clear} selectMode={convSel.selectMode} onToggleSelectMode={convSel.toggleSelectMode} />
            {listLoading && <ConversationListSkeleton />}
            {!listLoading && visibleConversations.length === 0 && (
              <p className="text-muted-foreground text-sm">
                {archivedView ? t('noArchivedConversations') : t('noConversations')}
              </p>
            )}
            {visibleConversations.map((conversation) => (
              <SelectableRow key={conversation.id} checked={convSel.selected.has(conversation.id)} onToggle={() => convSel.toggle(conversation.id)} label="Select conversation" selectMode={convSel.selectMode}>
              <button
                key={conversation.id}
                onClick={() => void openConversation(conversation)}
                className={cn(
                  'hover:bg-muted w-full rounded-md px-3 py-2 text-left',
                  selected?.id === conversation.id && 'bg-muted'
                )}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium">
                    {conversation.display_name ??
                      conversation.customer_email ??
                      ''}
                  </span>
                  {conversation.unread_count > 0 && (
                    <Badge>{conversation.unread_count}</Badge>
                  )}
                </span>
                <span className="block truncate text-sm">
                  {conversation.subject ?? t('noSubject')}
                </span>
                <span className="text-muted-foreground block truncate text-xs">
                  {conversation.customer_email ?? ''}
                  {conversation.last_message_text
                    ? ` · ${conversation.last_message_text}`
                    : ''}
                </span>
                {conversation.last_message_at && (
                  <span className="text-muted-foreground block text-xs">
                    {new Date(conversation.last_message_at).toLocaleString(
                      locale
                    )}
                  </span>
                )}
              </button>
            </SelectableRow>
            ))}
          </div>
        </PanelLeft>

        <PanelCenter empty={!selected} emptyTitle={t('selectConversation')}>
<PanelCenterHeader>
            <h2 className="truncate text-sm font-semibold">
              {selected
                ? (selected.subject ?? t('noSubject'))
                : t('selectConversation')}
            </h2>
            {selected && (
              <p className="truncate text-xs text-muted-foreground">
                {selected.display_name ?? ''}{' '}
                {selected.customer_email ? `<${selected.customer_email}>` : ''}
              </p>
            )}
            {selected && (
              <ConversationDetails contact={selected.contact} email={selected.customer_email} />
            )}
          </PanelCenterHeader>
          <div className="flex min-h-0 flex-1 flex-col space-y-3 p-4">
            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
              {messages.map((message, idx) => {
                const mine = message.direction === 'outbound';
                const prev = messages[idx - 1];
                const grouped = prev && prev.direction === message.direction;
                return (
                <div key={message.id} className={cn('flex w-full', mine ? 'justify-end' : 'justify-start', grouped ? 'mt-0.5' : 'mt-3')}>
                  <div className={cn(
                    'max-w-[85%] px-3.5 py-2.5 text-sm shadow-sm sm:max-w-[75%]',
                    mine
                      ? 'bg-primary text-primary-foreground rounded-3xl rounded-br-md'
                      : 'bg-muted rounded-3xl rounded-bl-md'
                  )}>
                    <p className={cn('mb-1 truncate text-[11px] font-medium opacity-70', mine && 'text-right')}>{mine ? (message.email_from ?? 'You') : (message.email_from ?? selected?.customer_email ?? '')}</p>
                    {idx === 0 && message.subject && (
                      <p className="mb-1 font-semibold">{message.subject}</p>
                    )}
                    {message.content_text
                      ? <EmailBody text={message.content_text} />
                      : message.source === 'resend_metadata_only'
                        ? <p>{t('bodyNotFetched')}</p> : null}
                    <AttachmentList value={message.attachments} />
                    <p className={cn('mt-1 text-[10px] opacity-60', mine && 'text-right')}>
                      {new Date(message.created_at).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })}
                      {message.status === 'failed' ? ` · ${t('failed')}` : ''}
                    </p>
                  </div>
                </div>
                );
              })}
              {selected && messagesLoading && <ThreadSkeleton />}
              {selected && !messagesLoading && messages.length === 0 && (
                <p className="text-muted-foreground text-sm">
                  {t('noMessages')}
                </p>
              )}
            </div>
            {selected && !isViewer && (
              <div className="space-y-2">
                {replyBlocked && (
                  <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
                    {t('mailboxNotConfigured')}
                  </p>
                )}
                <StagedAttachments value={staged} onChange={setStaged} />
                <div className="flex items-end gap-2">
                  <AttachPicker value={staged} onChange={setStaged} disabled={busy || replyBlocked} voice={false} />
                  {/* [CUSTOM EDIT] canned-responses "/" picker */}
                  <div className="relative min-w-0 flex-1">
                    <CannedPicker value={reply} onInsert={setReply} />
                    <Textarea
                      value={reply}
                      onChange={(e) => setReply(e.target.value)}
                      placeholder={t('replyPlaceholder')}
                      disabled={busy || replyBlocked}
                      rows={3}
                    />
                  </div>
                  <Button
                    onClick={() => void sendReply()}
                    disabled={busy || replyBlocked || (!reply.trim() && !staged.length)}
                  >
                    {busy ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Send className="h-4 w-4" />
                    )}
                    {t('send')}
                  </Button>
                </div>
              </div>
            )}
            {selected && isViewer && (
              <p className="text-muted-foreground text-sm">{t('viewerOnly')}</p>
            )}
          </div>
        </PanelCenter>

        <PanelRight>
<div className="space-y-1">
            <h2 className="truncate text-sm font-semibold">{selected ? (selected.display_name ?? selected.customer_email ?? t('conversations')) : t('selectConversation')}</h2>
          </div>
          <div className="space-y-4">
            {selected ? (
              <>
                <p className="truncate font-medium">{selected.display_name ?? selected.customer_email ?? ''}</p>
                <ConversationDetails contact={selected.contact} email={selected.customer_email} />
                {selected.subject && <p className="text-sm text-muted-foreground">{selected.subject}</p>}
              </>
            ) : (
              <p className="text-sm text-muted-foreground">{t('conversationsHelp')}</p>
            )}
            {mailbox && (
              <div className="space-y-1 border-t pt-3 text-sm text-muted-foreground">
                <p>{mailbox.inboundReady ? t('inboundReady') : t('inboundNotReady')}</p>
                <p>{mailbox.replyReady ? t('replyReady', { via: 'SMTP/Resend' }) : t('replyNotReady')}</p>
              </div>
            )}
          </div>
        </PanelRight>
      <Dialog open={composeOpen} onOpenChange={setComposeOpen}>
        <DialogContent className="max-h-[90dvh] w-[calc(100vw-2rem)] max-w-lg overflow-y-auto">
          <DialogHeader><DialogTitle>{t('composeTitle')}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            {replyBlocked && (
              <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">{t('mailboxNotConfigured')}</p>
            )}
            <div className="space-y-1">
              <label className="text-sm font-medium">{t('composeTo')}</label>
              <Input value={composeTo} onChange={(e) => setComposeTo(e.target.value)} placeholder={t('composeToPlaceholder')} inputMode="email" autoComplete="off" />
              {contactHits.length > 0 && (
                <div className="max-h-36 overflow-y-auto rounded-md border">
                  {contactHits.map((c) => (
                    <button key={c.id} type="button" className="hover:bg-muted block w-full px-3 py-2 text-left text-sm"
                      onClick={() => setComposeTo(c.name ? `${c.name} <${c.email}>` : c.email)}>
                      <span className="block truncate font-medium">{c.name ?? c.email}</span>
                      <span className="text-muted-foreground block truncate text-xs">{c.email}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="space-y-1">
              <label className="text-sm font-medium">{t('composeSubject')}</label>
              <Input value={composeSubject} onChange={(e) => setComposeSubject(e.target.value)} placeholder={t('composeSubjectPlaceholder')} />
            </div>
            <div className="space-y-1">
              <label className="text-sm font-medium">{t('composeBody')}</label>
              <div className="relative">
                <CannedPicker value={composeBody} onInsert={setComposeBody} />
                <Textarea value={composeBody} onChange={(e) => setComposeBody(e.target.value)} placeholder={t('composeBodyPlaceholder')} rows={8} />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <AttachPicker value={composeStaged} onChange={setComposeStaged} disabled={composeBusy || replyBlocked} voice={false} />
              <StagedAttachments value={composeStaged} onChange={setComposeStaged} />
            </div>
            <Button className="w-full sm:w-auto" onClick={() => void sendCompose()}
              disabled={composeBusy || replyBlocked || !composeTo.trim() || !composeSubject.trim() || !composeBody.trim()}>
              {composeBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              {t('composeSend')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </PanelShell>
  );
}
