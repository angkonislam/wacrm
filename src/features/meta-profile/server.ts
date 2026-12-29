// [CUSTOM — Angkon's fork] Meta sender profile (FB + IG).
// Server-only: fetch sender name/avatar/username from Graph
// with the Page token, store on the conversation, and make
// sure the customer exists as a CRM contact (FB parity with
// IG's contacts.instagram_id). Every step is fail-soft — a
// profile miss must never break message ingest or inbox load.
// Dev-mode note: profile reads work for app-role/test users
// under Standard access; real customers need Advanced access
// (App Review). Failures are logged with Meta's reason.

import type { SupabaseClient } from "@supabase/supabase-js";
import { decrypt } from "@/lib/whatsapp/encryption";
import {
  formatGraphError,
  parseMetaProfile,
  profileFields,
  type MetaChannel,
  type MetaProfile,
} from "./logic";

const GRAPH_VERSION = "v21.0";

export async function fetchMetaProfile(
  channel: MetaChannel,
  token: string,
  externalUserId: string,
): Promise<MetaProfile> {
  const empty: MetaProfile = { name: null, username: null, avatarUrl: null };
  try {
    const res = await fetch(
      `https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(externalUserId)}?fields=${profileFields(channel)}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    const data = (await res.json().catch(() => ({}))) as {
      error?: unknown;
    };
    if (!res.ok || data.error) {
      console.error(
        `[meta-profile] ${channel} profile fetch failed: ${formatGraphError(data.error, res.status)}`,
      );
      return empty;
    }
    return parseMetaProfile(channel, data);
  } catch (err) {
    console.error(
      `[meta-profile] ${channel} profile fetch error:`,
      err instanceof Error ? err.message : err,
    );
    return empty;
  }
}

const CONTACT_ID_COLUMN: Record<MetaChannel, string> = {
  facebook: "facebook_id",
  instagram: "instagram_id",
};

/**
 * Find-or-create the CRM contact for a Meta sender and link
 * the conversation. Fills name/avatar/username when missing;
 * never overwrites staff-edited values. phone stays ''.
 */
export async function ensureMetaContact(
  db: SupabaseClient,
  input: {
    accountId: string;
    channel: MetaChannel;
    conversationId: string;
    existingContactId: string | null;
    externalUserId: string;
    profile: MetaProfile;
    ownerUserId: string | null;
  },
): Promise<string | null> {
  const idColumn = CONTACT_ID_COLUMN[input.channel];
  try {
    let contactId = input.existingContactId;
    if (!contactId) {
      const { data: existing, error: findError } = await db
        .from("contacts")
        .select("id, name, avatar_url")
        .eq("account_id", input.accountId)
        .eq(idColumn, input.externalUserId)
        .maybeSingle();
      if (findError) return null; // migration pending — skip
      contactId = (existing?.id as string | undefined) ?? null;
      if (existing) {
        const patch: Record<string, unknown> = {};
        if (!existing.name && input.profile.name) patch.name = input.profile.name;
        if (!existing.avatar_url && input.profile.avatarUrl) {
          patch.avatar_url = input.profile.avatarUrl;
        }
        if (input.channel === "instagram" && input.profile.username) {
          patch.instagram_username = input.profile.username;
        }
        if (Object.keys(patch).length) {
          await db
            .from("contacts")
            .update(patch)
            .eq("id", existing.id)
            .eq("account_id", input.accountId);
        }
      }
    }
    if (!contactId) {
      let userId = input.ownerUserId;
      if (!userId) {
        const { data: owner } = await db
          .from("profiles")
          .select("id")
          .eq("account_id", input.accountId)
          .eq("account_role", "owner")
          .limit(1)
          .maybeSingle();
        userId = (owner?.id as string | undefined) ?? null;
      }
      if (!userId) return null;
      const { data, error } = await db
        .from("contacts")
        .insert({
          user_id: userId,
          account_id: input.accountId,
          name: input.profile.name,
          phone: "",
          avatar_url: input.profile.avatarUrl,
          [idColumn]: input.externalUserId,
          ...(input.channel === "instagram"
            ? { instagram_username: input.profile.username }
            : {}),
        })
        .select("id")
        .single();
      if (error || !data) {
        const { data: retry } = await db
          .from("contacts")
          .select("id")
          .eq("account_id", input.accountId)
          .eq(idColumn, input.externalUserId)
          .maybeSingle();
        contactId = (retry?.id as string | undefined) ?? null;
      } else {
        contactId = data.id as string;
      }
    }
    if (contactId && contactId !== input.existingContactId) {
      await db
        .from("channel_conversations")
        .update({ contact_id: contactId })
        .eq("id", input.conversationId)
        .eq("account_id", input.accountId);
    }
    return contactId;
  } catch {
    return null; // contact work must never break ingest
  }
}

/**
 * Resolve + store a conversation's sender profile, then
 * ensure its contact. `known` carries name/username already
 * present in the webhook payload (comments) to skip Graph.
 */
export async function resolveConversationProfile(
  db: SupabaseClient,
  input: {
    accountId: string;
    channel: MetaChannel;
    conversationId: string;
    existingContactId: string | null;
    externalUserId: string;
    token: string | null;
    ownerUserId: string | null;
    known?: Partial<MetaProfile>;
  },
): Promise<MetaProfile> {
  let profile: MetaProfile = {
    name: input.known?.name ?? null,
    username: input.known?.username ?? null,
    avatarUrl: input.known?.avatarUrl ?? null,
  };
  if ((!profile.name || !profile.avatarUrl) && input.token) {
    const fetched = await fetchMetaProfile(
      input.channel,
      input.token,
      input.externalUserId,
    );
    profile = {
      name: profile.name ?? fetched.name,
      username: profile.username ?? fetched.username,
      avatarUrl: profile.avatarUrl ?? fetched.avatarUrl,
    };
  }
  const patch: Record<string, unknown> = {};
  if (profile.name) patch.display_name = profile.name;
  if (profile.avatarUrl) patch.avatar_url = profile.avatarUrl;
  if (profile.username) patch.external_username = profile.username;
  if (Object.keys(patch).length) {
    // Pre-103 fallback: retry with display_name only.
    const { error } = await db
      .from("channel_conversations")
      .update(patch)
      .eq("id", input.conversationId)
      .eq("account_id", input.accountId);
    if (error && profile.name) {
      await db
        .from("channel_conversations")
        .update({ display_name: profile.name })
        .eq("id", input.conversationId)
        .eq("account_id", input.accountId);
    }
  }
  await ensureMetaContact(db, { ...input, profile });
  return profile;
}

/**
 * Lazy backfill on inbox load: conversations still missing a
 * display name get one profile fetch each (capped), so old
 * threads heal without waiting for a new message. Returns
 * true when any row changed (caller refetches the list).
 */
export async function backfillMissingProfiles(
  db: SupabaseClient,
  accountId: string,
  channel: MetaChannel,
  rows: Array<{
    id: string;
    external_user_id: string;
    display_name: string | null;
    contact_id?: string | null;
  }>,
  cap = 5,
): Promise<boolean> {
  const missing = rows.filter((r) => !r.display_name).slice(0, cap);
  if (!missing.length) return false;
  try {
    const { data: integration } = await db
      .from("channel_integrations")
      .select("enabled, access_token_encrypted, created_by")
      .eq("account_id", accountId)
      .eq("channel", channel)
      .maybeSingle();
    if (!integration?.enabled || !integration.access_token_encrypted) {
      return false;
    }
    const token = decrypt(integration.access_token_encrypted as string);
    let changed = false;
    for (const row of missing) {
      const profile = await resolveConversationProfile(db, {
        accountId,
        channel,
        conversationId: row.id,
        existingContactId: row.contact_id ?? null,
        externalUserId: row.external_user_id,
        token,
        ownerUserId: (integration.created_by as string | null) ?? null,
      });
      if (profile.name) changed = true;
    }
    return changed;
  } catch (err) {
    console.error(
      `[meta-profile] ${channel} backfill failed:`,
      err instanceof Error ? err.message : err,
    );
    return false;
  }
}

/**
 * Atomic conversation touch via RPC (migration 103), with
 * the old read-modify-write as pre-migration fallback.
 */
export async function touchChannelConversation(
  db: SupabaseClient,
  accountId: string,
  conversationId: string,
  text: string | null,
  customerMessage: boolean,
): Promise<void> {
  const { error } = await db.rpc("touch_channel_conversation", {
    p_conversation_id: conversationId,
    p_account_id: accountId,
    p_text: text,
    p_customer_message: customerMessage,
  });
  if (!error) return;
  const now = new Date().toISOString();
  const { data } = await db
    .from("channel_conversations")
    .select("unread_count")
    .eq("id", conversationId)
    .eq("account_id", accountId)
    .maybeSingle();
  await db
    .from("channel_conversations")
    .update({
      last_message_text: text?.slice(0, 200) ?? null,
      last_message_at: now,
      ...(customerMessage
        ? {
            last_customer_message_at: now,
            unread_count: ((data?.unread_count as number) ?? 0) + 1,
          }
        : {}),
    })
    .eq("id", conversationId)
    .eq("account_id", accountId);
}
