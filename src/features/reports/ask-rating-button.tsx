// [CUSTOM — Angkon's fork]
// Manual "Ask rating" button (Chatwoot-gap #4 CSAT). Creates a
// one-time rating link via the API, then hands the message text
// to the inbox: channel pages insert it into the reply box
// (staff reviews + sends); the WhatsApp thread copies it to the
// clipboard (its composer owns its text). Never auto-sends.

'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Loader2, Star } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { ReportChannel } from './logic';

export function AskRatingButton({
  channel,
  conversationId,
  onMessage,
}: {
  channel: ReportChannel;
  conversationId: string;
  /** Insert the rating message into the reply box when given. */
  onMessage?: (message: string) => void;
}) {
  const t = useTranslations('Reports');
  const [busy, setBusy] = useState(false);

  const ask = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/reports/csat/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel, conversationId }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        message?: string;
        error?: string;
      };
      if (!res.ok || !data.message) {
        toast.error(
          data.error === 'pending_migration'
            ? t('askRatingPending')
            : t('askRatingFailed')
        );
        return;
      }
      if (onMessage) {
        onMessage(data.message);
        toast.success(t('askRatingInserted'));
      } else {
        await navigator.clipboard.writeText(data.message);
        toast.success(t('askRatingCopied'));
      }
    } catch {
      toast.error(t('askRatingFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={busy}
      onClick={() => void ask()}
    >
      {busy ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      ) : (
        <Star className="h-3.5 w-3.5" />
      )}
      {t('askRating')}
    </Button>
  );
}
