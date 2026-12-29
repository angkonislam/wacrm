// [CUSTOM — Angkon's fork] Conversation actions logic (pure, tested).
export const CONVERSATION_ACTIONS = ["archive", "unarchive", "delete", "mark_read", "mark_unread"] as const;
export type ConversationAction = (typeof CONVERSATION_ACTIONS)[number];
export const ACTION_CHANNELS = ["whatsapp", "facebook", "instagram", "tiktok", "website", "email"] as const;
export type ActionChannel = (typeof ACTION_CHANNELS)[number];
export interface ActionItem { id: string; channel: ActionChannel }

export function parseActionRequest(body: unknown): { action: ConversationAction; items: ActionItem[] } | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (!CONVERSATION_ACTIONS.includes(b.action as ConversationAction)) return null;
  if (!Array.isArray(b.items) || b.items.length === 0 || b.items.length > 200) return null;
  const items: ActionItem[] = [];
  for (const raw of b.items) {
    if (!raw || typeof raw !== "object") return null;
    const r = raw as Record<string, unknown>;
    if (typeof r.id !== "string" || !r.id) return null;
    if (!ACTION_CHANNELS.includes(r.channel as ActionChannel)) return null;
    items.push({ id: r.id, channel: r.channel as ActionChannel });
  }
  return { action: b.action as ConversationAction, items };
}

/** Delete is owner/admin only; the rest agent+. */
export function minRoleForAction(action: ConversationAction): "admin" | "agent" {
  return action === "delete" ? "admin" : "agent";
}

export function tableForChannel(channel: ActionChannel): "conversations" | "channel_conversations" {
  return channel === "whatsapp" ? "conversations" : "channel_conversations";
}

export function updateForAction(action: ConversationAction, nowIso: string): Record<string, unknown> | null {
  switch (action) {
    case "archive": return { archived_at: nowIso };
    case "unarchive": return { archived_at: null };
    case "mark_read": return { unread_count: 0 };
    case "mark_unread": return { unread_count: 1 };
    case "delete": return null;
  }
}
