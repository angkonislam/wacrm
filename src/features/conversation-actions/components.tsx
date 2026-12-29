// [CUSTOM — Angkon's fork] Bulk conversation actions UI shared by
// every channel list + unified Inbox: row checkbox, archived
// toggle, action bar (archive/unarchive, mark read/unread,
// delete with confirm). Delete is enforced owner/admin server-side.
"use client";

import { useCallback, useState } from "react";
import { Archive, ArchiveRestore, Mail, MailOpen, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ActionChannel, ConversationAction } from "./logic";

export function useConversationSelection() {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const toggle = useCallback((key: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }, []);
  const clear = useCallback(() => setSelected(new Set()), []);
  return { selected, toggle, clear };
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
    <input
      type="checkbox"
      checked={checked}
      aria-label={label}
      onClick={(e) => e.stopPropagation()}
      onChange={onToggle}
      className="h-4 w-4 shrink-0 cursor-pointer accent-primary"
    />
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
}: {
  items: { id: string; channel: ActionChannel }[];
  archivedView: boolean;
  onToggleArchivedView: () => void;
  onDone: () => void;
  onClear: () => void;
}) {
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
    <div className="mb-1 flex flex-wrap items-center gap-1">
      <Button size="sm" variant={archivedView ? "default" : "outline"} onClick={onToggleArchivedView}>
        <Archive className="mr-1 h-3.5 w-3.5" /> Archived
      </Button>
      {items.length > 0 && (
        <>
          <span className="text-xs text-muted-foreground">{items.length} selected</span>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(archivedView ? "unarchive" : "archive")}>
            {archivedView ? <ArchiveRestore className="mr-1 h-3.5 w-3.5" /> : <Archive className="mr-1 h-3.5 w-3.5" />}
            {archivedView ? "Unarchive" : "Archive"}
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void act("mark_read")}>
            <MailOpen className="mr-1 h-3.5 w-3.5" /> Read
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void act("mark_unread")}>
            <Mail className="mr-1 h-3.5 w-3.5" /> Unread
          </Button>
          <Button size="sm" variant="destructive" disabled={busy} onClick={() => void act("delete")}>
            <Trash2 className="mr-1 h-3.5 w-3.5" /> Delete
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={onClear} aria-label="Clear selection">
            <X className="h-3.5 w-3.5" />
          </Button>
        </>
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
}: {
  checked: boolean;
  onToggle: () => void;
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex items-start gap-1", className)}>
      <span className="pt-3 pl-1">
        <RowCheckbox checked={checked} onToggle={onToggle} label={label} />
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
