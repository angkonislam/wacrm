// [CUSTOM — Angkon's fork]
// Public customer rating page (Chatwoot-gap #4 CSAT): opened
// from the /rate/<token> link, no login. One-time token — after
// answering (or expiry) the page shows the final state.

'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2, Star } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { cn } from '@/lib/utils';

type State = 'loading' | 'pending' | 'answered' | 'expired' | 'invalid';

export function RatePage({ token }: { token: string }) {
  const t = useTranslations('Reports');
  const [state, setState] = useState<State>('loading');
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch(
          `/api/reports/csat/rate/${encodeURIComponent(token)}`
        );
        const data = (await res.json().catch(() => ({}))) as { state?: string };
        setState(
          data.state === 'pending' ||
            data.state === 'answered' ||
            data.state === 'expired'
            ? data.state
            : 'invalid'
        );
      } catch {
        setState('invalid');
      }
    })();
  }, [token]);

  const submit = useCallback(async () => {
    if (rating < 1) {
      setError(t('rateSelect'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/reports/csat/rate/${encodeURIComponent(token)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rating, comment }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as { state?: string };
      if (res.ok) {
        setState('answered');
      } else if (data.state === 'answered' || data.state === 'expired') {
        setState(data.state);
      } else {
        setError(t('rateFailed'));
      }
    } catch {
      setError(t('rateFailed'));
    } finally {
      setBusy(false);
    }
  }, [comment, rating, t, token]);

  return (
    <div className="bg-background flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>{t('rateTitle')}</CardTitle>
          <CardDescription>{t('rateSubtitle')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {state === 'loading' && (
            <Loader2 className="text-muted-foreground h-5 w-5 animate-spin" />
          )}
          {state === 'answered' && <p className="text-sm">{t('rateThanks')}</p>}
          {state === 'expired' && <p className="text-sm">{t('rateExpired')}</p>}
          {state === 'invalid' && <p className="text-sm">{t('rateInvalid')}</p>}
          {state === 'pending' && (
            <>
              <div className="flex justify-center gap-1">
                {[1, 2, 3, 4, 5].map((stars) => (
                  <button
                    key={stars}
                    type="button"
                    aria-label={`${stars}`}
                    onClick={() => setRating(stars)}
                    className="p-1"
                  >
                    <Star
                      className={cn(
                        'h-9 w-9',
                        stars <= rating
                          ? 'fill-primary text-primary'
                          : 'text-muted-foreground'
                      )}
                    />
                  </button>
                ))}
              </div>
              <Textarea
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder={t('rateCommentPlaceholder')}
                maxLength={1000}
              />
              {error && <p className="text-destructive text-sm">{error}</p>}
              <Button
                className="w-full"
                disabled={busy}
                onClick={() => void submit()}
              >
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                {t('rateSubmit')}
              </Button>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
