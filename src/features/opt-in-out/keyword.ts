// [CUSTOM — Angkon's fork] Opt-in/Opt-out (roadmap #6): apply an
// incoming STOP/START-style keyword to the contact. Called from the
// WhatsApp webhook (one [CUSTOM EDIT] hook) with the service-role
// client. Never throws and never sends a reply — an auto-reply would
// need an approved template / open 24h window handling, which is out
// of scope until WhatsApp is connected (see README).

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  isMissingOptInColumn,
  normalizeOptInStatus,
  optInTransition,
  parseOptKeyword,
  type OptKeywordAction,
} from "./logic";

export async function applyOptKeyword(
  db: SupabaseClient,
  contactId: string,
  text: string | null | undefined,
  now: Date = new Date(),
): Promise<OptKeywordAction | null> {
  const action = parseOptKeyword(text);
  if (!action || !contactId) return null;

  try {
    const { data, error } = await db
      .from("contacts")
      .select("marketing_opt_in")
      .eq("id", contactId)
      .single();
    if (error) {
      if (!isMissingOptInColumn(error)) {
        console.error("[opt-in-out] keyword lookup failed:", error.message);
      }
      return null;
    }

    const patch = optInTransition(
      normalizeOptInStatus(
        (data as { marketing_opt_in?: string | null } | null)
          ?.marketing_opt_in,
      ),
      action,
      "keyword",
      now,
      action === "opt_out" ? "keyword" : undefined,
    );
    if (!patch) return null; // already in that status — nothing to do

    const { error: updateError } = await db
      .from("contacts")
      .update(patch)
      .eq("id", contactId);
    if (updateError) {
      if (!isMissingOptInColumn(updateError)) {
        console.error("[opt-in-out] keyword update failed:", updateError.message);
      }
      return null;
    }
    return action;
  } catch (err) {
    console.error("[opt-in-out] keyword handling failed:", err);
    return null;
  }
}
