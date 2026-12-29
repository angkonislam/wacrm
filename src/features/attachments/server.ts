// [CUSTOM — Angkon's fork] Attachments (all channels), server side.
// Mirror inbound provider media into the private chat-media
// bucket (provider URLs expire), sign our proxy URLs for
// external fetchers (Meta/TikTok/website visitor), and read
// attachment bytes back for email sending. All best-effort:
// a mirror failure keeps the provider URL so the agent can
// still open it while it lives.

import type { SupabaseClient } from "@supabase/supabase-js";
import { buildMediaPath } from "@/lib/storage/upload-media";
import { mediaProxyUrl } from "@/lib/storage/media-ref";
import { resolveMetaMediaLink } from "@/lib/storage/media-access";
import {
  MAX_ATTACHMENT_BYTES,
  isAllowedMime,
  normalizeMime,
  kindFromMime,
  type ChannelAttachment,
} from "./logic";

export const ATTACHMENT_BUCKET = "chat-media" as const;

/** Signed/external URL a third party (Meta, visitor) can fetch. */
export async function externalAttachmentUrl(
  att: ChannelAttachment,
  accountId: string,
): Promise<string | null> {
  if (!att.url) return null;
  try {
    return await resolveMetaMediaLink(att.url, accountId);
  } catch {
    return null;
  }
}

/**
 * Download an inbound provider file and store it under the
 * account folder. Returns the attachment with a proxy URL, or
 * the original attachment unchanged on any failure / oversize /
 * disallowed type.
 */
export async function mirrorInboundAttachment(
  db: SupabaseClient,
  accountId: string,
  att: ChannelAttachment,
  fetchImpl: typeof fetch = fetch,
): Promise<ChannelAttachment> {
  if (!att.url || att.url.startsWith("/api/media/")) return att;
  try {
    const res = await fetchImpl(att.url, {
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) return att;
    const mime =
      res.headers.get("content-type")?.split(";")[0].trim() || att.mime;
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length === 0 || buffer.length > MAX_ATTACHMENT_BYTES) {
      return att;
    }
    const finalMime = isAllowedMime(mime) ? normalizeMime(mime) : att.mime;
    if (!isAllowedMime(finalMime)) return att;
    const path = buildMediaPath(accountId, att.name, Date.now(), "inbound");
    const { error } = await db.storage
      .from(ATTACHMENT_BUCKET)
      .upload(path, buffer, { contentType: finalMime, upsert: false });
    if (error) return att;
    return {
      ...att,
      mime: finalMime,
      size: buffer.length,
      kind: kindFromMime(finalMime),
      url: mediaProxyUrl(ATTACHMENT_BUCKET, path),
    };
  } catch {
    return att;
  }
}

export async function mirrorInboundAttachments(
  db: SupabaseClient,
  accountId: string,
  attachments: ChannelAttachment[],
): Promise<ChannelAttachment[]> {
  const out: ChannelAttachment[] = [];
  for (const att of attachments) {
    out.push(await mirrorInboundAttachment(db, accountId, att));
  }
  return out;
}

/** Store raw bytes (email attachment download) as an attachment. */
export async function storeAttachmentBytes(
  db: SupabaseClient,
  accountId: string,
  name: string,
  mime: string,
  buffer: Buffer,
): Promise<ChannelAttachment> {
  const base: ChannelAttachment = {
    name,
    mime,
    size: buffer.length,
    url: null,
    kind: kindFromMime(mime),
  };
  if (
    buffer.length === 0 ||
    buffer.length > MAX_ATTACHMENT_BYTES ||
    !isAllowedMime(mime)
  ) {
    return base;
  }
  const path = buildMediaPath(accountId, name, Date.now(), "inbound");
  const { error } = await db.storage
    .from(ATTACHMENT_BUCKET)
    .upload(path, buffer, { contentType: mime, upsert: false });
  if (error) return base;
  return { ...base, url: mediaProxyUrl(ATTACHMENT_BUCKET, path) };
}

/** Read an uploaded attachment's bytes back (for email send). */
export async function readAttachmentBytes(
  db: SupabaseClient,
  att: ChannelAttachment,
): Promise<Buffer | null> {
  if (!att.url) return null;
  const prefix = `/api/media/${ATTACHMENT_BUCKET}/`;
  if (!att.url.startsWith(prefix)) return null;
  const path = att.url
    .slice(prefix.length)
    .split("/")
    .map((s) => decodeURIComponent(s))
    .join("/");
  const { data, error } = await db.storage
    .from(ATTACHMENT_BUCKET)
    .download(path);
  if (error || !data) return null;
  return Buffer.from(await data.arrayBuffer());
}
