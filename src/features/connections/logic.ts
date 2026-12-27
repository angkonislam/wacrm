// [CUSTOM — Angkon's fork] Connections hub (2026-12-27).
// One page listing every external connection with its real brand
// icon, live status and last activity; clicking a card opens the
// that connection's setup panel inside Connections itself. This file
// is the pure card catalogue + status derivation (unit-tested);
// the API route only fetches rows, the page only renders.

export type ConnectionId =
  | "whatsapp"
  | "facebook"
  | "instagram"
  | "tiktok"
  | "website"
  | "email"
  | "woocommerce"
  | "ai-agent"
  | "notifications";

export type ConnectionState = "connected" | "disabled" | "not-connected";

export interface ConnectionStatus {
  id: ConnectionId;
  state: ConnectionState;
  /** ISO timestamp of the last known activity, or null. */
  lastActivityAt: string | null;
  /** Non-secret detail shown under the name (page name, store URL…). */
  detail: string | null;
}

export interface ConnectionCard {
  id: ConnectionId;
  /** Existing Settings section this card opens. */
  settingsTab: string;
}

/**
 * Card order: customer channels first, then shop/AI/notification
 * helpers. Facebook and Instagram are separate cards (separate
 * setup sections), so the list Angkon approved (8 items with
 * FB+IG counted together) renders as 9 cards.
 */
export const CONNECTION_CARDS: ConnectionCard[] = [
  { id: "whatsapp", settingsTab: "whatsapp" },
  { id: "facebook", settingsTab: "facebook" },
  { id: "instagram", settingsTab: "instagram" },
  { id: "tiktok", settingsTab: "tiktok" },
  { id: "website", settingsTab: "website" },
  { id: "email", settingsTab: "email" },
  { id: "woocommerce", settingsTab: "woocommerce" },
  { id: "ai-agent", settingsTab: "ai-agent" },
  { id: "notifications", settingsTab: "mobile" },
];

/** Setup lives INSIDE Connections (Angkon 2026-12-27: one place,
 *  not duplicated in Settings). Old /settings?tab=… links redirect
 *  here from the settings page. */
export function settingsHref(card: ConnectionCard): string {
  return `/connections?setup=${card.settingsTab}`;
}

export function isConnectionSetup(value: string | null): boolean {
  return !!value && CONNECTION_CARDS.some((c) => c.settingsTab === value);
}

/**
 * Shared rule: configured + enabled = connected; configured but
 * switched off = disabled; anything else = not connected.
 */
export function deriveState(
  configured: boolean,
  enabled: boolean,
): ConnectionState {
  if (!configured) return "not-connected";
  return enabled ? "connected" : "disabled";
}

export function channelStatus(
  id: ConnectionId,
  row: {
    enabled?: boolean | null;
    external_id?: string | null;
    display_name?: string | null;
    hasToken?: boolean;
    last_event_at?: string | null;
  } | null,
): ConnectionStatus {
  // Website has no token — the public site key IS the setup.
  const configured =
    id === "website"
      ? Boolean(row?.external_id)
      : Boolean(row?.hasToken && row?.external_id);
  return {
    id,
    state: deriveState(configured, row?.enabled ?? true),
    lastActivityAt: row?.last_event_at ?? null,
    detail: row?.display_name ?? null,
  };
}

export function emptyStatuses(): ConnectionStatus[] {
  return CONNECTION_CARDS.map((c) => ({
    id: c.id,
    state: "not-connected" as ConnectionState,
    lastActivityAt: null,
    detail: null,
  }));
}
