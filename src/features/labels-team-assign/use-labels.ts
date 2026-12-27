"use client";
// [CUSTOM — Angkon's fork]
// Client state for labels + team assign on one channel. Every inbox
// (WhatsApp list/thread, channel pages) mounts its own instance;
// mutations broadcast a window event so sibling instances refetch
// and chips/filters stay in sync without prop drilling upstream.

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  groupLinksByConversation,
  type ConversationLabel,
  type LabelChannel,
  type LabelLink,
  type TeamMember,
} from "./logic";

const CHANGED_EVENT = "wacrm:labels-changed";

export function notifyLabelsChanged() {
  window.dispatchEvent(new Event(CHANGED_EVENT));
}

export interface LabelsState {
  pendingMigration: boolean;
  labels: ConversationLabel[];
  linksByConversation: Map<string, string[]>;
  members: TeamMember[];
  assignments: Record<string, string | null>;
  currentUserId: string | null;
  canEdit: boolean;
  reload: () => Promise<void>;
  toggleLabel: (
    conversationId: string,
    labelId: string,
    attached: boolean,
  ) => Promise<boolean>;
  assign: (
    conversationId: string,
    assigneeId: string | null,
  ) => Promise<boolean>;
}

export function useLabels(channel: LabelChannel): LabelsState {
  const [pendingMigration, setPendingMigration] = useState(false);
  const [labels, setLabels] = useState<ConversationLabel[]>([]);
  const [links, setLinks] = useState<LabelLink[]>([]);
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [assignments, setAssignments] = useState<
    Record<string, string | null>
  >({});
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [canEdit, setCanEdit] = useState(false);

  const reload = useCallback(async () => {
    try {
      const res = await fetch(`/api/labels?channel=${channel}`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = await res.json().catch(() => ({}));
      setPendingMigration(Boolean(data.pendingMigration));
      setLabels(data.labels ?? []);
      setLinks(data.links ?? []);
      setMembers(data.members ?? []);
      setAssignments(data.assignments ?? {});
      setCurrentUserId(data.currentUserId ?? null);
      setCanEdit(Boolean(data.canEdit));
    } catch {
      /* labels are best-effort; inbox must never crash on them */
    }
  }, [channel]);

  useEffect(() => {
    void reload();
    const onChanged = () => void reload();
    window.addEventListener(CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(CHANGED_EVENT, onChanged);
  }, [reload]);

  const toggleLabel = useCallback(
    async (conversationId: string, labelId: string, attached: boolean) => {
      // Optimistic local update, then persist + sync siblings.
      setLinks((prev) =>
        attached
          ? [
              ...prev,
              { label_id: labelId, channel, conversation_id: conversationId },
            ]
          : prev.filter(
              (l) =>
                !(
                  l.label_id === labelId &&
                  l.conversation_id === conversationId
                ),
            ),
      );
      try {
        const res = await fetch("/api/labels/attach", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ labelId, channel, conversationId, attached }),
        });
        if (!res.ok) throw new Error(String(res.status));
        notifyLabelsChanged();
        return true;
      } catch {
        void reload();
        return false;
      }
    },
    [channel, reload],
  );

  const assign = useCallback(
    async (conversationId: string, assigneeId: string | null) => {
      setAssignments((prev) => ({ ...prev, [conversationId]: assigneeId }));
      try {
        const res = await fetch("/api/labels/assign", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ channel, conversationId, assigneeId }),
        });
        if (!res.ok) throw new Error(String(res.status));
        notifyLabelsChanged();
        return true;
      } catch {
        void reload();
        return false;
      }
    },
    [channel, reload],
  );

  const linksByConversation = useMemo(
    () => groupLinksByConversation(links),
    [links],
  );

  return {
    pendingMigration,
    labels,
    linksByConversation,
    members,
    assignments,
    currentUserId,
    canEdit,
    reload,
    toggleLabel,
    assign,
  };
}
