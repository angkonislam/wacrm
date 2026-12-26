"use client";
// [CUSTOM — Angkon's fork]
// Shared labels + assign UI for every inbox: label chips, the
// per-conversation bar (attach/detach + assign/unassign) and the
// list filter bar (by label / mine / unassigned / by assignee).
// Viewer = read-only (chips shown, controls hidden/disabled).

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ChevronDown, Tag, UserRound, X } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { AssigneeFilter, ConversationLabel } from "./logic";
import type { LabelsState } from "./use-labels";

export function LabelChips({
  labels,
  className,
}: {
  labels: ConversationLabel[];
  className?: string;
}) {
  if (labels.length === 0) return null;
  return (
    <span className={cn("flex flex-wrap items-center gap-1", className)}>
      {labels.map((label) => (
        <span
          key={label.id}
          className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium text-white"
          style={{ backgroundColor: label.color }}
        >
          {label.name}
        </span>
      ))}
    </span>
  );
}

export function labelsForConversation(
  state: LabelsState,
  conversationId: string,
): ConversationLabel[] {
  const ids = state.linksByConversation.get(conversationId) ?? [];
  return state.labels.filter((l) => ids.includes(l.id));
}

function memberName(state: LabelsState, userId: string | null | undefined) {
  if (!userId) return null;
  return state.members.find((m) => m.user_id === userId)?.full_name || null;
}

/** Bar shown for the open conversation: labels + assignee. */
export function LabelsAssignBar({
  state,
  conversationId,
  assignedAgentId,
  onAssigned,
}: {
  state: LabelsState;
  conversationId: string;
  /** Falls back to the hook's assignment map when not supplied. */
  assignedAgentId?: string | null;
  onAssigned?: (assigneeId: string | null) => void;
}) {
  const t = useTranslations("Labels");
  const [busy, setBusy] = useState(false);
  const attached = labelsForConversation(state, conversationId);
  const attachedIds = new Set(attached.map((l) => l.id));
  const assignee =
    assignedAgentId !== undefined
      ? assignedAgentId
      : (state.assignments[conversationId] ?? null);
  const assigneeName = memberName(state, assignee);

  if (state.pendingMigration && state.labels.length === 0) {
    return (
      <p className="border-b border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs">
        {t("pendingMigration")}
      </p>
    );
  }

  const toggle = async (labelId: string, next: boolean) => {
    setBusy(true);
    const ok = await state.toggleLabel(conversationId, labelId, next);
    setBusy(false);
    if (!ok) toast.error(t("saveFailed"));
  };
  const doAssign = async (assigneeId: string | null) => {
    setBusy(true);
    const ok = await state.assign(conversationId, assigneeId);
    setBusy(false);
    if (ok) onAssigned?.(assigneeId);
    else toast.error(t("saveFailed"));
  };

  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-border bg-card px-3 py-2">
      <span className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
        <Tag className="h-3.5 w-3.5" /> {t("labels")}
      </span>
      <LabelChips labels={attached} />
      {attached.length === 0 && (
        <span className="text-xs text-muted-foreground">{t("noLabels")}</span>
      )}
      {state.canEdit && state.labels.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={busy}
            className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            {t("editLabels")} <ChevronDown className="h-3 w-3" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-h-64 w-56">
            {state.labels.map((label) => (
              <DropdownMenuCheckboxItem
                key={label.id}
                checked={attachedIds.has(label.id)}
                onCheckedChange={(checked) =>
                  void toggle(label.id, Boolean(checked))
                }
                className="text-sm"
              >
                <span className="flex items-center gap-2">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: label.color }}
                  />
                  <span className="truncate">{label.name}</span>
                </span>
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      <span className="ml-auto flex items-center gap-1 text-xs font-medium text-muted-foreground">
        <UserRound className="h-3.5 w-3.5" /> {t("assignee")}
      </span>
      <span className="text-xs">
        {assignee ? (assigneeName ?? t("assigned")) : t("unassigned")}
      </span>
      {state.canEdit && (
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={busy}
            className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            {t("assign")} <ChevronDown className="h-3 w-3" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-h-64 w-56">
            {state.members.map((member) => (
              <DropdownMenuItem
                key={member.user_id}
                onClick={() => void doAssign(member.user_id)}
                className={cn(
                  "text-sm",
                  member.user_id === assignee && "text-primary",
                )}
              >
                <span className="truncate">
                  {member.full_name || t("unnamedMember")}
                  {member.user_id === state.currentUserId
                    ? ` (${t("me")})`
                    : ""}
                </span>
              </DropdownMenuItem>
            ))}
            {assignee && (
              <DropdownMenuItem
                onClick={() => void doAssign(null)}
                className="text-sm"
              >
                <X className="mr-1 h-3.5 w-3.5" /> {t("unassign")}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

/** List filters: by label (multi, OR) + assignee (mine/unassigned/member). */
export function LabelsFilterBar({
  state,
  selectedLabelIds,
  onLabelIdsChange,
  assignee,
  onAssigneeChange,
}: {
  state: LabelsState;
  selectedLabelIds: string[];
  onLabelIdsChange: (ids: string[]) => void;
  assignee: AssigneeFilter;
  onAssigneeChange: (value: AssigneeFilter) => void;
}) {
  const t = useTranslations("Labels");
  if (state.pendingMigration && state.labels.length === 0) return null;

  const toggleLabel = (id: string) =>
    onLabelIdsChange(
      selectedLabelIds.includes(id)
        ? selectedLabelIds.filter((x) => x !== id)
        : [...selectedLabelIds, id],
    );
  const assigneeLabel =
    assignee === "all"
      ? t("filterAssignee")
      : assignee === "mine"
        ? t("filterMine")
        : assignee === "unassigned"
          ? t("filterUnassigned")
          : (memberName(state, assignee) ?? t("filterAssignee"));

  return (
    <div className="flex flex-wrap items-center gap-1">
      {state.labels.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger
            className={cn(
              "inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs hover:bg-muted",
              selectedLabelIds.length > 0
                ? "text-primary"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Tag className="h-3.5 w-3.5" /> {t("labels")}
            {selectedLabelIds.length > 0 && (
              <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground">
                {selectedLabelIds.length}
              </span>
            )}
            <ChevronDown className="h-3 w-3" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-h-64 w-56">
            {state.labels.map((label) => (
              <DropdownMenuCheckboxItem
                key={label.id}
                checked={selectedLabelIds.includes(label.id)}
                onCheckedChange={() => toggleLabel(label.id)}
                className="text-sm"
              >
                <span className="flex items-center gap-2">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: label.color }}
                  />
                  <span className="truncate">{label.name}</span>
                </span>
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      <DropdownMenu>
        <DropdownMenuTrigger
          className={cn(
            "inline-flex h-7 max-w-44 items-center gap-1 rounded-md px-2 text-xs hover:bg-muted",
            assignee !== "all"
              ? "text-primary"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          <UserRound className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{assigneeLabel}</span>
          <ChevronDown className="h-3 w-3 shrink-0" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="max-h-64 w-56">
          <DropdownMenuItem
            onClick={() => onAssigneeChange("all")}
            className={cn("text-sm", assignee === "all" && "text-primary")}
          >
            {t("filterAllAssignees")}
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => onAssigneeChange("mine")}
            className={cn("text-sm", assignee === "mine" && "text-primary")}
          >
            {t("filterMine")}
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => onAssigneeChange("unassigned")}
            className={cn(
              "text-sm",
              assignee === "unassigned" && "text-primary",
            )}
          >
            {t("filterUnassigned")}
          </DropdownMenuItem>
          {state.members.map((member) => (
            <DropdownMenuItem
              key={member.user_id}
              onClick={() => onAssigneeChange(member.user_id)}
              className={cn(
                "text-sm",
                assignee === member.user_id && "text-primary",
              )}
            >
              <span className="truncate">
                {member.full_name || t("unnamedMember")}
              </span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
