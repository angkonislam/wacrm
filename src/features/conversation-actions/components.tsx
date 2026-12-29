// [CUSTOM — Angkon's fork] Bulk conversation actions UI shared by
// every channel list + unified Inbox: row checkbox, archived
// toggle, action bar (archive/unarchive, mark read/unread,
// delete with confirm). Delete is enforced owner/admin server-side.
"use client";

import { useCallback, useState } from "react";
import { Archive, ArchiveRestore, CheckSquare, Mail, MailOpen, Trash2, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import type { ActionChannel, ConversationAction } from "./logic";

export function useConversationSelection() {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // [CUSTOM EDIT] Select mode (2026-12-29): checkboxes stay hidden
  // until the user presses Select (Messenger/Gmail style).
  const [selectMode, setSelectMode] = useState(false);
  const toggle = useCallback((key: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }, []);
  const clear = useCallback(() => setSelected(new Set()), []);
  const toggleSelectMode = useCallback(() => {
    setSelectMode((v) => !v);
    setSelected(new Set());
  }, []);
  const exitSelectMode = useCallback(() => {
    setSelectMode(false);
    setSelected(new Set());
  }, []);
  return { selected, toggle, clear, selectMode, toggleSelectMode, exitSelectMode };
}

export function RowCheckbox({
  checked,
  onToggle,
  label,
}: {
  checked: boolean;
  onToggle: () => void;
  label: string;
}) {
  return (
    <span onClick={(e) => e.stopPropagation()} className="inline-flex">
      <Checkbox checked={checked} aria-label={label} onCheckedChange={onToggle} />
    </span>
  );
}

export async function runConversationAction(
  action: ConversationAction,
  items: { id: string; channel: ActionChannel }[],
): Promise<boolean> {
  const res = await fetch("/api/omni/conversations/actions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, items }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    toast.error(
      res.status === 403
        ? "Only owner/admin can delete conversations"
        : (data.error ?? "Action failed"),
    );
    return false;
  }
  return true;
}

export function ConversationBulkBar({
  items,
  archivedView,
  onToggleArchivedView,
  onDone,
  onClear,
  selectMode,
  onToggleSelectMode,
}: {
  items: { id: string; channel: ActionChannel }[];
  archivedView: boolean;
  onToggleArchivedView: () => void;
  onDone: () => void;
  onClear: () => void;
  selectMode: boolean;
  onToggleSelectMode: () => void;
}) {
  const t = useTranslations("ConversationActions");
  const [busy, setBusy] = useState(false);
  const act = async (action: ConversationAction) => {
    if (action === "delete" && !window.confirm(
      `Delete ${items.length} conversation(s) permanently? This cannot be undone.`,
    )) return;
    setBusy(true);
    try {
      if (await runConversationAction(action, items)) {
        toast.success("Done");
        onClear();
        onDone();
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="relative z-10 mb-1 flex flex-wrap items-center gap-1">
      <Button size="sm" variant={archivedView ? "default" : "outline"} onClick={onToggleArchivedView}>
        <Archive className="mr-1 h-3.5 w-3.5" /> {t("archived")}
      </Button>
      <Button size="sm" variant={selectMode ? "default" : "outline"} onClick={onToggleSelectMode} aria-pressed={selectMode}>
        <CheckSquare className="mr-1 h-3.5 w-3.5" /> {selectMode ? t("done") : t("select")}
      </Button>
      {selectMode && items.length === 0 && (
        <span className="text-xs text-muted-foreground">{t("selectHint")}</span>
      )}
      {selectMode && items.length > 0 && (
        <div className="flex w-full flex-wrap items-center gap-1">
          <span className="text-xs text-muted-foreground">{t("selectedCount", { count: items.length })}</span>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(archivedView ? "unarchive" : "archive")}>
            {archivedView ? <ArchiveRestore className="mr-1 h-3.5 w-3.5" /> : <Archive className="mr-1 h-3.5 w-3.5" />}
            {archivedView ? t("unarchive") : t("archive")}
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void act("mark_read")}>
            <MailOpen className="mr-1 h-3.5 w-3.5" /> {t("markRead")}
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void act("mark_unread")}>
            <Mail className="mr-1 h-3.5 w-3.5" /> {t("markUnread")}
          </Button>
          <Button size="sm" variant="destructive" disabled={busy} onClick={() => void act("delete")}>
            <Trash2 className="mr-1 h-3.5 w-3.5" /> {t("delete")}
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={onClear} aria-label="Clear selection">
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      )}
    </div>
  );
}

export function SelectableRow({
  checked,
  onToggle,
  label,
  children,
  className,
  selectMode,
}: {
  checked: boolean;
  onToggle: () => void;
  label: string;
  children: React.ReactNode;
  className?: string;
  selectMode: boolean;
}) {
  if (!selectMode) return <>{children}</>;
  return (
    <div
      className={cn("flex items-start gap-1 rounded-lg", checked && "bg-accent/60", className)}
      onClickCapture={(e) => {
        // In select mode a tap toggles selection instead of opening
        // the conversation (Messenger/Gmail behaviour).
        e.preventDefault();
        e.stopPropagation();
        onToggle();
      }}
    >
      <span className="pt-3 pl-1">
        <RowCheckbox checked={checked} onToggle={onToggle} label={label} />
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
