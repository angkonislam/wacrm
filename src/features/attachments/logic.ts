// [CUSTOM — Angkon's fork] Attachments (all channels).
// Shared attachment shape stored in channel_messages.attachments
// (migration 098, JSONB array). Files live in the private
// chat-media bucket; `url` is the auth-gated /api/media proxy
// path for our uploads, or the provider URL for inbound media
// that could not be mirrored. `url: null` = metadata only
// (e.g. Brevo email attachment without a download key) — the
// UI shows the name/size and the file stays in Gmail.

export interface ChannelAttachment {
  name: string;
  mime: string;
  size: number | null;
  url: string | null;
  kind: "image" | "video" | "audio" | "file";
}

export const MAX_ATTACHMENTS = 5;
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB

export const ALLOWED_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/heic",
  "image/heif",
  "image/avif",
  "image/bmp",
  "image/tiff",
  "video/mp4",
  "audio/mpeg",
  "audio/ogg",
  "audio/mp4",
  "application/pdf",
  "application/msword",
  "application/vnd.ms-excel",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/zip",
  "text/plain",
  "text/csv",
] as const;

export function kindFromMime(mime: string): ChannelAttachment["kind"] {
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  return "file";
}

export function isAllowedMime(mime: string): boolean {
  return (ALLOWED_MIME_TYPES as readonly string[]).includes(mime);
}

/** Meta attachment type for Messenger/IG sends. */
export function metaAttachmentType(
  att: ChannelAttachment,
): "image" | "video" | "audio" | "file" {
  return att.kind;
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}
function asString(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

const PROXY_URL = /^\/api\/media\/chat-media\/account-[0-9a-fA-F-]{36}\//;

/**
 * Validate attachments coming from the CRM client (agent
 * uploads). Only our own chat-media proxy URLs are accepted —
 * a client can never inject an arbitrary external URL that
 * Meta/email would then fetch/send. Returns null on any
 * invalid entry (caller 400s), [] for none.
 */
export function sanitizeClientAttachments(
  value: unknown,
): ChannelAttachment[] | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > MAX_ATTACHMENTS) return null;
  const out: ChannelAttachment[] = [];
  for (const raw of value) {
    const rec = asRecord(raw);
    if (!rec) return null;
    const name = asString(rec.name)?.slice(0, 200);
    const mime = asString(rec.mime) ?? "";
    const url = asString(rec.url);
    const size =
      typeof rec.size === "number" && Number.isFinite(rec.size)
        ? rec.size
        : null;
    if (!name || !url || !PROXY_URL.test(url)) return null;
    if (!isAllowedMime(mime)) return null;
    if (size !== null && (size < 0 || size > MAX_ATTACHMENT_BYTES)) {
      return null;
    }
    out.push({ name, mime, size, url, kind: kindFromMime(mime) });
  }
  return out;
}

/** Parse Meta (Messenger/IG) message.attachments[] webhook shape. */
export function parseMetaAttachments(message: unknown): ChannelAttachment[] {
  const rec = asRecord(message);
  const list = Array.isArray(rec?.attachments) ? rec.attachments : [];
  const out: ChannelAttachment[] = [];
  for (const raw of list) {
    const att = asRecord(raw);
    if (!att) continue;
    const type = asString(att.type) ?? "file";
    if (type === "story_mention" || type === "template") continue;
    const payload = asRecord(att.payload);
    const url = asString(payload?.url);
    if (!url) continue;
    const mime =
      type === "image"
        ? "image/jpeg"
        : type === "video"
          ? "video/mp4"
          : type === "audio"
            ? "audio/mpeg"
            : "application/octet-stream";
    const name =
      url.split(/[?#]/)[0].split("/").pop()?.slice(0, 200) || `${type}-attachment`;
    out.push({
      name,
      mime,
      size: null,
      url,
      kind:
        type === "image" || type === "video" || type === "audio"
          ? type
          : "file",
    });
    if (out.length >= MAX_ATTACHMENTS) break;
  }
  return out;
}

/** Preview text for conversation lists when a message is media-only. */
export function attachmentPreview(
  text: string | null,
  attachments: ChannelAttachment[],
): string | null {
  if (text) return text;
  if (!attachments.length) return text;
  const first = attachments[0];
  const label =
    first.kind === "image"
      ? "📷 Photo"
      : first.kind === "video"
        ? "🎬 Video"
        : first.kind === "audio"
          ? "🎤 Audio"
          : `📎 ${first.name}`;
  return attachments.length > 1
    ? `${label} +${attachments.length - 1}`
    : label;
}

/** Coerce a DB JSONB value into attachments for rendering. */
export function coerceAttachments(value: unknown): ChannelAttachment[] {
  if (!Array.isArray(value)) return [];
  const out: ChannelAttachment[] = [];
  for (const raw of value) {
    const rec = asRecord(raw);
    if (!rec) continue;
    const name = asString(rec.name);
    if (!name) continue;
    const mime = asString(rec.mime) ?? "application/octet-stream";
    out.push({
      name,
      mime,
      size: typeof rec.size === "number" ? rec.size : null,
      url: asString(rec.url),
      kind:
        rec.kind === "image" ||
        rec.kind === "video" ||
        rec.kind === "audio" ||
        rec.kind === "file"
          ? rec.kind
          : kindFromMime(mime),
    });
  }
  return out;
}

/**
 * True when a channel_messages query failed only because
 * migration 098 (attachments column) has not applied yet
 * (deploy window). Callers retry without the column so
 * threads/messages never disappear over a pending migration.
 */
export function isMissingAttachmentsColumn(error: unknown): boolean {
  const e =
    error && typeof error === "object"
      ? (error as Record<string, unknown>)
      : null;
  const message = `${typeof e?.message === "string" ? e.message : ""} ${
    typeof e?.code === "string" ? e.code : ""
  }`;
  return /attachments/.test(message) && /42703|PGRST204|does not exist|schema cache/.test(message);
}

/**
 * Migration-window fallback (2026-12-29): GitHub Actions
 * stopped after 2026-12-27, so migration 098 (attachments
 * column) may not be applied while code is live. Dropping
 * attachments on insert made inbound photos vanish with no
 * chip at all. Instead embed metadata as a trailer in
 * content_text; readers extract + strip it. Once the column
 * exists this path is unused.
 */
const TRAILER_RE = /\n?\[\[wacrm-attachments:([A-Za-z0-9_-]+)\]\]\s*$/;
export function embedAttachmentsTrailer(text: string | null, atts: ChannelAttachment[]): string | null {
  if (!atts.length) return text;
  const encoded = Buffer.from(JSON.stringify(atts), 'utf8').toString('base64url');
  return `${text ?? ''}\n[[wacrm-attachments:${encoded}]]`;
}
export function extractAttachmentsTrailer(text: string | null): { text: string | null; attachments: ChannelAttachment[] } {
  if (!text) return { text, attachments: [] };
  const m = text.match(TRAILER_RE);
  if (!m) return { text, attachments: [] };
  try {
    const parsed = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8'));
    return { text: text.replace(TRAILER_RE, '') || null, attachments: coerceAttachments(parsed) };
  } catch { return { text, attachments: [] }; }
}
