// [CUSTOM — Angkon's fork]
// Labels + team assign (Chatwoot-gap #2): one label system for
// WhatsApp + Facebook/Instagram/TikTok/Website conversations, plus
// team assignment (WhatsApp reuses upstream assigned_agent_id;
// channel threads get the same column in migration 087).
// Pure helpers live here so they are unit-testable without React.

export const LABEL_CHANNELS = [
  "whatsapp",
  "facebook",
  "instagram",
  "tiktok",
  "website",
] as const;
export type LabelChannel = (typeof LABEL_CHANNELS)[number];

export function isLabelChannel(raw: unknown): raw is LabelChannel {
  return (
    typeof raw === "string" &&
    (LABEL_CHANNELS as readonly string[]).includes(raw)
  );
}

export interface ConversationLabel {
  id: string;
  name: string;
  color: string;
}

export interface LabelLink {
  label_id: string;
  channel: LabelChannel;
  conversation_id: string;
}

export interface TeamMember {
  user_id: string;
  full_name: string;
  role: string;
}

/** Palette offered in Settings; any #rrggbb is accepted by the API. */
export const LABEL_COLORS = [
  "#ef4444",
  "#f59e0b",
  "#eab308",
  "#22c55e",
  "#14b8a6",
  "#3b82f6",
  "#8b5cf6",
  "#ec4899",
  "#64748b",
] as const;

export const SEED_LABELS: Array<{ name: string; color: string }> = [
  { name: "Urgent", color: "#ef4444" },
  { name: "Payment pending", color: "#f59e0b" },
  { name: "Complaint", color: "#ec4899" },
  { name: "VIP", color: "#8b5cf6" },
];

/** Validate + normalize a label create/edit payload. Null = invalid. */
export function validateLabelInput(raw: {
  name?: unknown;
  color?: unknown;
}): { name: string; color: string } | null {
  if (typeof raw.name !== "string") return null;
  const name = raw.name.trim().replace(/\s+/g, " ");
  if (name.length < 1 || name.length > 40) return null;
  const color =
    typeof raw.color === "string" && /^#[0-9a-fA-F]{6}$/.test(raw.color)
      ? raw.color.toLowerCase()
      : null;
  if (!color) return null;
  return { name, color };
}

/** Seed examples not already present (case-insensitive by name). */
export function missingSeedLabels(
  existing: Array<{ name: string }>,
): Array<{ name: string; color: string }> {
  const have = new Set(existing.map((l) => l.name.trim().toLowerCase()));
  return SEED_LABELS.filter((s) => !have.has(s.name.toLowerCase()));
}

/** conversation_id -> label ids, for one channel's links. */
export function groupLinksByConversation(
  links: LabelLink[],
): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const link of links) {
    const arr = map.get(link.conversation_id) ?? [];
    if (!arr.includes(link.label_id)) arr.push(link.label_id);
    map.set(link.conversation_id, arr);
  }
  return map;
}

export type AssigneeFilter = "all" | "mine" | "unassigned" | string;

export interface LabelAssignFilter {
  /** Selected label ids; OR logic (any selected label matches). */
  labelIds: string[];
  assignee: AssigneeFilter;
  currentUserId: string | null;
}

/**
 * Whether one conversation passes the label + assignee filters.
 * Empty label selection and assignee "all" are no-ops.
 */
export function matchesLabelAssignFilter(
  conversationId: string,
  assignedAgentId: string | null | undefined,
  linksByConversation: Map<string, string[]>,
  filter: LabelAssignFilter,
): boolean {
  if (filter.labelIds.length > 0) {
    const attached = linksByConversation.get(conversationId) ?? [];
    if (!filter.labelIds.some((id) => attached.includes(id))) return false;
  }
  switch (filter.assignee) {
    case "all":
      return true;
    case "mine":
      return !!filter.currentUserId && assignedAgentId === filter.currentUserId;
    case "unassigned":
      return !assignedAgentId;
    default:
      return assignedAgentId === filter.assignee;
  }
}

export function filterByLabelsAssign<T>(
  items: T[],
  getId: (item: T) => string,
  getAssignee: (item: T) => string | null | undefined,
  linksByConversation: Map<string, string[]>,
  filter: LabelAssignFilter,
): T[] {
  if (filter.labelIds.length === 0 && filter.assignee === "all") {
    return items;
  }
  return items.filter((item) =>
    matchesLabelAssignFilter(
      getId(item),
      getAssignee(item),
      linksByConversation,
      filter,
    ),
  );
}

/** True when migration 087 has not applied yet (preview before merge). */
export function isMissingLabelsTable(error: unknown): boolean {
  const text =
    error instanceof Error
      ? error.message
      : typeof error === "object" && error !== null
        ? JSON.stringify(error)
        : String(error ?? "");
  return /labels|conversation_labels|assigned_agent_id|42P01|42703|PGRST204|PGRST205/.test(
    text,
  );
}
