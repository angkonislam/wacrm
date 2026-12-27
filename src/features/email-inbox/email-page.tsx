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
import { Loader2, Mail, Send } from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
// [CUSTOM EDIT] canned-responses "/" picker.
import { CannedPicker } from '@/features/canned-responses/picker';

interface Conversation {
  id: string;
  customer_email: string | null;
  subject: string | null;
  display_name: string | null;
  last_message_text: string | null;
  last_message_at: string | null;
  unread_count: number;
  contact_id: string | null;
}
interface Message {
  id: string;
  direction: 'inbound' | 'outbound';
  sender_type: string;
  content_text: string | null;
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

export function EmailPage() {
  const t = useTranslations('EmailInbox');
  const locale = useLocale();
  const { isViewer } = useAuth();
  const [pendingMigration, setPendingMigration] = useState(false);
  const [mailbox, setMailbox] = useState<Mailbox | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selected, setSelected] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);

  const loadConversations = useCallback(async () => {
    const res = await fetch('/api/email/conversations');
    if (!res.ok) return;
    const data = await res.json();
    setPendingMigration(Boolean(data.pendingMigration));
    setMailbox(data.mailbox ?? null);
    setConversations(data.conversations ?? []);
  }, []);

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  const openConversation = async (conversation: Conversation) => {
    setSelected(conversation);
    const res = await fetch(
      `/api/email/conversations?conversationId=${conversation.id}`
    );
    if (res.ok) {
      const data = await res.json();
      setMessages(data.messages ?? []);
      setMailbox(data.mailbox ?? mailbox);
      void loadConversations();
    }
  };

  const sendReply = async () => {
    if (!selected || !reply.trim()) return;
    setBusy(true);
    try {
      const res = await fetch('/api/email/reply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId: selected.id, text: reply }),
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
      toast.success(t('sent'));
      await openConversation(selected);
    } finally {
      setBusy(false);
    }
  };

  const replyBlocked = !mailbox?.replyReady;

  return (
    <div className="space-y-4 p-4">
      <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
        <Mail className="h-6 w-6" /> {t('pageTitle')}
        <Badge variant="secondary">Email</Badge>
      </h1>
      {pendingMigration && (
        <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          {t('pendingMigration')}
        </p>
      )}
      {!pendingMigration && mailbox && !mailbox.inboundReady && (
        <p className="text-muted-foreground rounded-md border p-3 text-sm">
          {t('inboundNotConfigured')}
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
        <Card>
          <CardHeader>
            <CardTitle>{t('conversations')}</CardTitle>
            <CardDescription>{t('conversationsHelp')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-1">
            {conversations.length === 0 && (
              <p className="text-muted-foreground text-sm">
                {t('noConversations')}
              </p>
            )}
            {conversations.map((conversation) => (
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
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="truncate">
              {selected
                ? (selected.subject ?? t('noSubject'))
                : t('selectConversation')}
            </CardTitle>
            {selected && (
              <CardDescription className="truncate">
                {selected.display_name ?? ''}{' '}
                {selected.customer_email ? `<${selected.customer_email}>` : ''}
              </CardDescription>
            )}
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="max-h-[55vh] space-y-2 overflow-y-auto">
              {messages.map((message) => (
                <div
                  key={message.id}
                  className={cn(
                    'max-w-[85%] rounded-lg px-3 py-2 text-sm',
                    message.direction === 'outbound'
                      ? 'bg-primary text-primary-foreground ml-auto'
                      : 'bg-muted'
                  )}
                >
                  {message.subject && (
                    <p className="mb-1 font-medium">{message.subject}</p>
                  )}
                  <p className="whitespace-pre-wrap">
                    {message.content_text ??
                      (message.source === 'resend_metadata_only'
                        ? t('bodyNotFetched')
                        : '')}
                  </p>
                  <p className="mt-1 text-[11px] opacity-70">
                    {message.direction === 'inbound'
                      ? (message.email_from ?? '')
                      : (message.email_to ?? '')}{' '}
                    · {new Date(message.created_at).toLocaleString(locale)}
                    {message.status === 'failed' ? ` · ${t('failed')}` : ''}
                  </p>
                </div>
              ))}
              {selected && messages.length === 0 && (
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
                <div className="flex items-end gap-2">
                  {/* [CUSTOM EDIT] canned-responses "/" picker */}
                  <div className="relative flex-1">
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
                    disabled={busy || replyBlocked || !reply.trim()}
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
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
