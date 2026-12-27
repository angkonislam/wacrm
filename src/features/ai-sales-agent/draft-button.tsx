// [CUSTOM — Angkon's fork] AI Sales Agent inbox control
// (feature 6 of 8, 2026-12-27; registry row 28).
// Shown next to every inbox composer: insert the stored AI
// draft (draft mode), generate a fresh catalog-grounded draft,
// see the paused/handover state, one-tap resume/pause.
// Inserting only fills the composer — a human always sends.

"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Bot, Loader2, Pause, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { AiChannel } from "./logic";

export function AiDraftButton({
  channel,
  conversationId,
  onInsert,
}: {
  channel: AiChannel;
  conversationId: string;
  onInsert: (text: string) => void;
}) {
  const t = useTranslations("AiSalesAgent");
  const [busy, setBusy] = useState(false);
  const [aiPaused, setAiPaused] = useState(false);
  const [pauseReason, setPauseReason] = useState<string | null>(null);
  const [pendingDraft, setPendingDraft] = useState<string | null>(null);
  const [enabled, setEnabled] = useState(false);

  const loadState = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/ai-sales-agent/state?channel=${channel}&conversationId=${conversationId}`,
        { cache: "no-store" },
      );
      if (!res.ok) return;
      const data = (await res.json()) as {
        enabled: boolean;
        aiPaused: boolean;
        pauseReason: string | null;
        pendingDraft: string | null;
      };
      setEnabled(data.enabled);
      setAiPaused(data.aiPaused);
      setPauseReason(data.pauseReason);
      setPendingDraft(data.pendingDraft);
    } catch {
      /* inbox control is best-effort */
    }
  }, [channel, conversationId]);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  const generate = useCallback(async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/ai-sales-agent/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel, conversationId }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        draft?: string;
        action?: string;
        handoverReason?: string | null;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? "draft");
      if (data.action === "handover") {
        toast.info(
          t("draftHandover", { reason: data.handoverReason ?? "handover" }),
        );
        void loadState();
        return;
      }
      if (data.draft) onInsert(data.draft);
    } catch {
      toast.error(t("draftFailed"));
    } finally {
      setBusy(false);
    }
  }, [channel, conversationId, onInsert, t, loadState]);

  const setPaused = useCallback(
    async (paused: boolean) => {
      setBusy(true);
      try {
        const res = await fetch("/api/ai-sales-agent/state", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ channel, conversationId, paused }),
        });
        if (!res.ok) throw new Error(String(res.status));
        setAiPaused(paused);
        if (!paused) setPauseReason(null);
        toast.success(paused ? t("paused") : t("resumed"));
      } catch {
        toast.error(t("draftFailed"));
      } finally {
        setBusy(false);
      }
    },
    [channel, conversationId, t],
  );

  if (!enabled) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {aiPaused ? (
        <>
          <span className="text-xs text-amber-700 dark:text-amber-300">
            {t("pausedBanner", { reason: pauseReason ?? "handover" })}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => void setPaused(false)}
          >
            <Play className="mr-1 h-3.5 w-3.5" />
            {t("resumeAi")}
          </Button>
        </>
      ) : (
        <>
          {pendingDraft ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => {
                onInsert(pendingDraft);
                setPendingDraft(null);
              }}
            >
              <Bot className="mr-1 h-3.5 w-3.5" />
              {t("insertDraft")}
            </Button>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void generate()}
            >
              {busy ? (
                <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Bot className="mr-1 h-3.5 w-3.5" />
              )}
              {busy ? t("generating") : t("draftButton")}
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => void setPaused(true)}
          >
            <Pause className="mr-1 h-3.5 w-3.5" />
            {t("pauseAi")}
          </Button>
        </>
      )}
    </div>
  );
}
