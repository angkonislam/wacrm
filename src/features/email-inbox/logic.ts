// [CUSTOM — Angkon's fork] Chatwoot-gap #5: Email inbox.
// Pure logic: address parsing, subject/thread keys, Resend
// (Svix) webhook signature verification, Resend event parsing,
// header threading extraction, SMTP message building, secret
// masking, mailbox config validation. No DB, no network —
// unit-tested in logic.test.ts. Server/DB code is in sync.ts
// and smtp.ts; UI in settings-panel.tsx / email-page.tsx.
//
// Live inbound = Resend inbound webhook (Svix signature) or
// Brevo inbound parsing webhook (shared-secret auth), fail-closed. There is no IMAP path: the never-implemented
// IMAP config/password stub was removed 2026-12-27.

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export { isMissingChannelTable } from '../facebook-channel/logic';

/** True when migration 090 has not landed yet (preview-safe). */
export function isMissingEmailTable(error: unknown): boolean {
  const e =
    error && typeof error === 'object'
      ? (error as Record<string, unknown>)
      : null;
  const message = `${typeof e?.message === 'string' ? e.message : ''} ${
    typeof e?.code === 'string' ? e.code : ''
  }`;
  return /email_settings|customer_email|email_message_id|in_reply_to|email_from|email_to|42P01|PGRST205/.test(
    message
  );
}

// ------------------------------------------------------------
// Addresses
// ------------------------------------------------------------

export interface ParsedAddress {
  name: string | null;
  /** Lowercase bare address, e.g. "customer@example.com". */
  address: string;
}

const ADDRESS_RE =
  /^[^\s@<>()[\]\\,;:"']+@[^\s@<>()[\]\\,;:"']+\.[^\s@<>()[\]\\,;:"']+$/;

export function isValidEmailAddress(value: string): boolean {
  return value.length <= 254 && ADDRESS_RE.test(value.trim());
}

/**
 * Parse one RFC 5322-ish address: `Name <a@b.com>`,
 * `"Quoted Name" <a@b.com>`, `<a@b.com>` or bare `a@b.com`.
 * Returns null for anything that is not a plausible address.
 */
export function parseEmailAddress(
  input: string | null | undefined
): ParsedAddress | null {
  if (!input) return null;
  const raw = input.trim();
  if (!raw) return null;
  const angle = raw.match(/^(.*?)<([^<>]+)>\s*$/);
  if (angle) {
    const address = angle[2].trim().toLowerCase();
    if (!isValidEmailAddress(address)) return null;
    let name = angle[1].trim().replace(/^"|"$/g, '').trim();
    name = decodeEncodedWords(name);
    return { name: name || null, address };
  }
  const address = raw.replace(/^"|"$/g, '').trim().toLowerCase();
  if (!isValidEmailAddress(address)) return null;
  return { name: null, address };
}

/** Parse a comma-separated address list (quotes respected loosely). */
export function parseAddressList(
  input: string | string[] | null | undefined
): ParsedAddress[] {
  if (!input) return [];
  const split = (v: string) => v.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/);
  const parts = Array.isArray(input) ? input.flatMap(split) : split(input);
  const out: ParsedAddress[] = [];
  for (const part of parts) {
    const parsed = parseEmailAddress(part);
    if (parsed && !out.some((p) => p.address === parsed.address)) {
      out.push(parsed);
    }
  }
  return out;
}

/** Decode RFC 2047 encoded-words (=?utf-8?B?...?= / ?Q?) in names/subjects. */
export function decodeEncodedWords(value: string): string {
  return value.replace(
    /=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g,
    (_m, _charset: string, encoding: string, text: string) => {
      try {
        if (encoding.toLowerCase() === 'b') {
          return Buffer.from(text, 'base64').toString('utf8');
        }
        const bytes: number[] = [];
        const qp = text.replace(/_/g, ' ');
        for (let i = 0; i < qp.length; i++) {
          if (
            qp[i] === '=' &&
            /^[0-9a-fA-F]{2}$/.test(qp.slice(i + 1, i + 3))
          ) {
            bytes.push(parseInt(qp.slice(i + 1, i + 3), 16));
            i += 2;
          } else {
            bytes.push(qp.charCodeAt(i) & 0xff);
          }
        }
        return Buffer.from(bytes).toString('utf8');
      } catch {
        return text;
      }
    }
  );
}

// ------------------------------------------------------------
// Subjects + threading
// ------------------------------------------------------------

const RE_PREFIX = /^(re|fwd?|aw|sv|回复|উত্তর)(\[\d+\])?\s*:\s*/i;

/** "Re: Re: Order #5 " -> "order #5" (thread-matching form). */
export function normalizeSubject(subject: string | null | undefined): string {
  let s = decodeEncodedWords((subject ?? '').trim());
  for (let i = 0; i < 10 && RE_PREFIX.test(s); i++) {
    s = s.replace(RE_PREFIX, '').trim();
  }
  return s.replace(/\s+/g, ' ').toLowerCase();
}

/** Subject for a reply: exactly one "Re: " prefix. */
export function replySubject(subject: string | null | undefined): string {
  const base = decodeEncodedWords((subject ?? '').trim()) || '(no subject)';
  return /^re\s*:/i.test(base) ? base : `Re: ${base}`;
}

export interface ComposeInput {
  to?: string;
  subject?: string;
  text?: string;
}

/**
 * Validate a Compose (new email) submission. Recipient may be a
 * bare address or "Name <a@b.com>"; subject required (thread
 * identity), body required. Lengths capped like replies.
 */
export function parseComposeInput(
  input: ComposeInput
):
  | { ok: true; value: { to: ParsedAddress; subject: string; text: string } }
  | { ok: false; field: 'to' | 'subject' | 'text' } {
  const to = parseEmailAddress(input.to ?? null);
  if (!to) return { ok: false, field: 'to' };
  const subject = decodeEncodedWords((input.subject ?? '').trim())
    .replace(/[\r\n]+/g, ' ')
    .slice(0, 500);
  if (!subject) return { ok: false, field: 'subject' };
  const text = (input.text ?? '').trim().slice(0, 20_000);
  if (!text) return { ok: false, field: 'text' };
  return { ok: true, value: { to, subject, text } };
}

/**
 * Conversation identity for one email thread. Message-ID
 * threading wins when headers are available; this subject+
 * sender key is the fallback so a customer's follow-ups about
 * the same subject land in one thread instead of many.
 */
export function threadKeyFor(
  customerEmail: string,
  subject: string | null | undefined
): string {
  return `email:${customerEmail.trim().toLowerCase()}|${normalizeSubject(subject)}`;
}

/** Normalize a Message-ID to "<id@host>" form, or null. */
export function normalizeMessageId(
  value: string | null | undefined
): string | null {
  if (!value) return null;
  const match = value.match(/<[^<>\s]+>/);
  if (match) return match[0];
  const bare = value.trim();
  return /^[^\s<>]+@[^\s<>]+$/.test(bare) ? `<${bare}>` : null;
}

/** All Message-IDs in a References / In-Reply-To header value. */
export function parseMessageIdList(value: string | null | undefined): string[] {
  if (!value) return [];
  const found = value.match(/<[^<>\s]+>/g) ?? [];
  return [...new Set(found)];
}

export interface ThreadRefs {
  messageId: string | null;
  inReplyTo: string | null;
  /** References chain, oldest first; last = direct parent. */
  references: string[];
}

/**
 * Extract threading headers. Accepts the shapes providers use:
 * a plain object map (any casing) or [{name, value}, ...].
 */
export function extractThreadRefs(headers: unknown): ThreadRefs {
  const get = (name: string): string | null => {
    if (Array.isArray(headers)) {
      for (const item of headers) {
        if (item && typeof item === 'object') {
          const rec = item as Record<string, unknown>;
          const key =
            typeof rec.name === 'string'
              ? rec.name
              : typeof rec.key === 'string'
                ? rec.key
                : null;
          if (key?.toLowerCase() === name && typeof rec.value === 'string') {
            return rec.value;
          }
        }
      }
      return null;
    }
    if (headers && typeof headers === 'object') {
      for (const [key, value] of Object.entries(
        headers as Record<string, unknown>
      )) {
        if (key.toLowerCase() === name && typeof value === 'string') {
          return value;
        }
      }
    }
    return null;
  };
  const references = parseMessageIdList(get('references'));
  const inReplyTo =
    normalizeMessageId(get('in-reply-to')) ??
    (references.length ? references[references.length - 1] : null);
  return {
    messageId: normalizeMessageId(get('message-id')),
    inReplyTo,
    references,
  };
}

// ------------------------------------------------------------
// Resend inbound webhook (Svix / Standard Webhooks signing)
// ------------------------------------------------------------

export interface SvixHeaders {
  id: string | null;
  timestamp: string | null;
  signature: string | null;
}

const SIGNATURE_TOLERANCE_SECONDS = 5 * 60;

/**
 * Verify a Resend webhook signature. Resend signs with Svix:
 * HMAC-SHA256 over `${svix-id}.${svix-timestamp}.${rawBody}`
 * keyed by the base64 part of the `whsec_…` signing secret;
 * the signature header is space-separated `v1,<base64>` pairs.
 * Fail-closed: missing secret/headers, stale timestamp or any
 * mismatch returns false. Raw body must be the exact bytes.
 */
export function verifyResendSignature(
  rawBody: string,
  headers: SvixHeaders,
  secret: string | null | undefined,
  nowSeconds: number = Math.floor(Date.now() / 1000)
): boolean {
  const cleanSecret = secret?.trim();
  if (!cleanSecret || !headers.id || !headers.timestamp || !headers.signature) {
    return false;
  }
  const timestamp = Number(headers.timestamp);
  if (!Number.isFinite(timestamp)) return false;
  if (Math.abs(nowSeconds - timestamp) > SIGNATURE_TOLERANCE_SECONDS) {
    return false;
  }
  let key: Buffer;
  try {
    key = cleanSecret.startsWith('whsec_')
      ? Buffer.from(cleanSecret.slice('whsec_'.length), 'base64')
      : Buffer.from(cleanSecret, 'utf8');
  } catch {
    return false;
  }
  if (key.length === 0) return false;
  const expected = createHmac('sha256', key)
    .update(`${headers.id}.${headers.timestamp}.${rawBody}`)
    .digest();
  for (const part of headers.signature.split(/\s+/)) {
    const [version, value] = part.split(',', 2);
    if (version !== 'v1' || !value) continue;
    let candidate: Buffer;
    try {
      candidate = Buffer.from(value, 'base64');
    } catch {
      continue;
    }
    if (
      candidate.length === expected.length &&
      timingSafeEqual(candidate, expected)
    ) {
      return true;
    }
  }
  return false;
}

// [CUSTOM EDIT] Attachments: inbound file metadata.
export interface InboundEmailAttachment {
  name: string;
  mime: string;
  size: number | null;
  /** Brevo DownloadToken / Resend attachment id, when given. */
  downloadToken: string | null;
  downloadUrl: string | null;
}

function parseAttachmentMeta(list: unknown): InboundEmailAttachment[] {
  if (!Array.isArray(list)) return [];
  const out: InboundEmailAttachment[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const rec = raw as Record<string, unknown>;
    const name =
      (typeof rec.Name === 'string' && rec.Name) ||
      (typeof rec.FileName === 'string' && rec.FileName) ||
      (typeof rec.filename === 'string' && rec.filename) ||
      (typeof rec.name === 'string' && rec.name) ||
      'attachment';
    const mime =
      (typeof rec.ContentType === 'string' && rec.ContentType) ||
      (typeof rec.content_type === 'string' && rec.content_type) ||
      (typeof rec.mime === 'string' && rec.mime) ||
      'application/octet-stream';
    const size =
      typeof rec.ContentLength === 'number'
        ? rec.ContentLength
        : typeof rec.size === 'number'
          ? rec.size
          : null;
    out.push({
      name: String(name).slice(0, 200),
      mime: String(mime).split(';')[0].trim(),
      size,
      downloadToken:
        (typeof rec.DownloadToken === 'string' && rec.DownloadToken) ||
        (typeof rec.downloadToken === 'string' && rec.downloadToken) ||
        (typeof rec.id === 'string' && rec.id) ||
        null,
      downloadUrl:
        (typeof rec.download_url === 'string' && rec.download_url) || null,
    });
    if (out.length >= 5) break;
  }
  return out;
}

export interface ResendInboundEvent {
  /** Resend's id for the received email (body fetch + dedupe). */
  emailId: string;
  from: ParsedAddress | null;
  to: ParsedAddress[];
  subject: string;
  messageId: string | null;
  attachmentCount: number;
  attachments: InboundEmailAttachment[];
}

/**
 * Parse a Resend `email.received` webhook payload. The webhook
 * carries METADATA ONLY (no body/headers) — the body is fetched
 * separately via GET /emails/receiving/{email_id}. Returns null
 * for other event types / malformed payloads.
 */
export function parseResendInboundEvent(
  payload: unknown
): ResendInboundEvent | null {
  if (!payload || typeof payload !== 'object') return null;
  const root = payload as Record<string, unknown>;
  if (root.type !== 'email.received') return null;
  const data =
    root.data && typeof root.data === 'object'
      ? (root.data as Record<string, unknown>)
      : null;
  if (!data) return null;
  const emailId = typeof data.email_id === 'string' ? data.email_id : '';
  if (!emailId) return null;
  const strList = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  return {
    emailId,
    from: parseEmailAddress(typeof data.from === 'string' ? data.from : null),
    to: parseAddressList([
      ...strList(data.to),
      ...strList(data.cc),
      ...strList(data.received_for),
    ]),
    subject:
      typeof data.subject === 'string' && data.subject.trim()
        ? decodeEncodedWords(data.subject.trim()).slice(0, 500)
        : '(no subject)',
    messageId: normalizeMessageId(
      typeof data.message_id === 'string' ? data.message_id : null
    ),
    attachmentCount: Array.isArray(data.attachments)
      ? data.attachments.length
      : 0,
    attachments: parseAttachmentMeta(data.attachments),
  };
}


export interface BrevoInboundEmail {
  /** Provider dedupe id, namespaced so it cannot clash with Resend ids. */
  emailId: string;
  from: ParsedAddress | null;
  to: ParsedAddress[];
  subject: string;
  messageId: string | null;
  attachmentCount: number;
  attachments: InboundEmailAttachment[];
  text: string | null;
  headers: unknown;
}

function brevoAddress(value: unknown): ParsedAddress | null {
  if (typeof value === 'string') return parseEmailAddress(value);
  if (!value || typeof value !== 'object') return null;
  const rec = value as Record<string, unknown>;
  const address =
    typeof rec.Address === 'string'
      ? rec.Address
      : typeof rec.address === 'string'
        ? rec.address
        : null;
  const parsed = parseEmailAddress(address);
  if (!parsed) return null;
  const name =
    typeof rec.Name === 'string'
      ? rec.Name
      : typeof rec.name === 'string'
        ? rec.name
        : null;
  return { address: parsed.address, name: name?.trim() || parsed.name };
}

function brevoAddressList(value: unknown): ParsedAddress[] {
  const items = Array.isArray(value) ? value : value ? [value] : [];
  const out: ParsedAddress[] = [];
  for (const item of items) {
    const parsed = brevoAddress(item);
    if (parsed && !out.some((p) => p.address === parsed.address)) out.push(parsed);
  }
  return out;
}

/**
 * Parse a Brevo inbound-parsing webhook. Brevo POSTs
 * `{ event: "inboundEmailProcessed", items: [...] }` with the full
 * body inline (unlike Resend's metadata-only webhook). Returns []
 * for other events / malformed payloads. Header names in Brevo's
 * `Headers` map are preserved for Message-ID threading; the
 * top-level MessageId/InReplyTo fields are folded in when the
 * header map lacks them.
 */
export function parseBrevoInboundEvent(payload: unknown): BrevoInboundEmail[] {
  if (!payload || typeof payload !== 'object') return [];
  const root = payload as Record<string, unknown>;
  if (root.event !== undefined && root.event !== 'inboundEmailProcessed') {
    return [];
  }
  if (!Array.isArray(root.items)) return [];
  const out: BrevoInboundEmail[] = [];
  for (const raw of root.items) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    if (
      item.event !== undefined &&
      item.event !== 'inboundEmailProcessed'
    ) {
      continue;
    }
    const messageId = normalizeMessageId(
      typeof item.MessageId === 'string' ? item.MessageId : null
    );
    const uuid = typeof item.Uuid === 'string' ? item.Uuid.trim() : '';
    const emailId = uuid
      ? `brevo:${uuid}`
      : messageId
        ? `brevo:${messageId}`
        : '';
    if (!emailId) continue;
    const headers: Record<string, string> = {};
    if (item.Headers && typeof item.Headers === 'object') {
      for (const [key, value] of Object.entries(
        item.Headers as Record<string, unknown>
      )) {
        if (typeof value === 'string') headers[key] = value;
        else if (Array.isArray(value)) {
          const first = value.find((v) => typeof v === 'string');
          if (typeof first === 'string') headers[key] = first;
        }
      }
    }
    const hasHeader = (name: string) =>
      Object.keys(headers).some((k) => k.toLowerCase() === name);
    if (messageId && !hasHeader('message-id')) {
      headers['Message-ID'] = messageId;
    }
    const inReplyTo = normalizeMessageId(
      typeof item.InReplyTo === 'string' ? item.InReplyTo : null
    );
    if (inReplyTo && !hasHeader('in-reply-to')) {
      headers['In-Reply-To'] = inReplyTo;
    }
    const rawText =
      typeof item.RawTextBody === 'string' && item.RawTextBody.trim()
        ? item.RawTextBody
        : typeof item.ExtractedMarkdownMessage === 'string' &&
            item.ExtractedMarkdownMessage.trim()
          ? item.ExtractedMarkdownMessage
          : typeof item.RawHtmlBody === 'string' && item.RawHtmlBody.trim()
            ? htmlToText(item.RawHtmlBody)
            : null;
    out.push({
      emailId,
      from: brevoAddress(item.From),
      to: [
        ...brevoAddressList(item.To),
        ...brevoAddressList(item.Cc),
        ...brevoAddressList(item.Recipients),
      ].filter(
        (p, i, arr) => arr.findIndex((x) => x.address === p.address) === i
      ),
      subject:
        typeof item.Subject === 'string' && item.Subject.trim()
          ? decodeEncodedWords(item.Subject.trim()).slice(0, 500)
          : '(no subject)',
      messageId,
      attachmentCount: Array.isArray(item.Attachments ?? item.attachments)
        ? ((item.Attachments ?? item.attachments) as unknown[]).length
        : 0,
      attachments: parseAttachmentMeta(item.Attachments ?? item.attachments),
      text: rawText ? rawText.slice(0, 50_000) : null,
      headers,
    });
  }
  return out;
}

/** Constant-time shared-secret check for the Brevo webhook. */
export function verifyBrevoSecret(
  provided: string | null | undefined,
  expected: string | null | undefined
): boolean {
  const a = provided?.trim();
  const b = expected?.trim();
  if (!a || !b) return false;
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Very small HTML -> text fallback for bodies without a text part. */
export function htmlToText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ------------------------------------------------------------
// Secrets: masking + config validation
// ------------------------------------------------------------

/**
 * What the UI may ever see of a saved secret: a fixed mask.
 * No prefix/suffix/length hints — plaintext (and ciphertext)
 * never leave the server after saving.
 */
export function maskSecret(secret: string | null | undefined): string | null {
  return secret ? '••••••••' : null;
}

export interface MailboxConfigInput {
  fromAddress?: string;
  fromName?: string;
  smtpHost?: string;
  smtpPort?: number | string;
  smtpUser?: string;
  smtpSecure?: boolean;
}

export interface MailboxConfig {
  fromAddress: string | null;
  fromName: string | null;
  smtpHost: string | null;
  smtpPort: number | null;
  smtpUser: string | null;
  smtpSecure: boolean;
}

const HOST_RE =
  /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;

export function isValidMailHost(host: string): boolean {
  return HOST_RE.test(host.trim());
}

/**
 * SSRF guard for admin-supplied mail hosts: the CRM server must
 * never be pointed at loopback/private/link-local targets.
 * Literal IPs and localhost names are rejected here; smtp.ts
 * also resolves DNS and rejects private results before dialing.
 */
export function isPrivateMailHost(host: string): boolean {
  const h = host
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local')) {
    return true;
  }
  const v4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    );
  }
  if (h.includes(':')) {
    // IPv6 literal: loopback, link-local, unique-local, unspecified.
    return (
      h === '::1' ||
      h === '::' ||
      h.startsWith('fe8') ||
      h.startsWith('fe9') ||
      h.startsWith('fea') ||
      h.startsWith('feb') ||
      h.startsWith('fc') ||
      h.startsWith('fd')
    );
  }
  return false;
}

function cleanPort(value: number | string | undefined): number | null {
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isInteger(n) && n > 0 && n < 65536
    ? n
    : null;
}

function cleanHost(value: string | undefined): string | null {
  const host = (value ?? '').trim().toLowerCase();
  return host && isValidMailHost(host) && !isPrivateMailHost(host)
    ? host
    : null;
}

function cleanText(value: string | undefined, max: number): string | null {
  const text = (value ?? '').trim().slice(0, max);
  return text || null;
}

/** Validate/normalize settings form input; invalid fields -> null. */
export function parseMailboxConfig(input: MailboxConfigInput): MailboxConfig {
  const from = parseEmailAddress(input.fromAddress ?? null);
  return {
    fromAddress: from?.address ?? null,
    fromName: cleanText(input.fromName, 120),
    smtpHost: cleanHost(input.smtpHost),
    smtpPort: cleanPort(input.smtpPort),
    smtpUser: cleanText(input.smtpUser, 254),
    smtpSecure: input.smtpSecure !== false,
  };
}

export interface MailboxStatus {
  /** Resend webhook can receive (signing secret saved). */
  inboundReady: boolean;
  /** A reply can actually be sent (SMTP complete, or Resend key + from). */
  replyReady: boolean;
  replyVia: 'smtp' | 'resend' | null;
}

export function mailboxStatus(input: {
  enabled: boolean;
  fromAddress: string | null;
  smtpHost: string | null;
  smtpUser: string | null;
  hasSmtpPassword: boolean;
  hasResendSigningSecret: boolean;
  hasResendApiKey: boolean;
}): MailboxStatus {
  const smtpReady = Boolean(
    input.smtpHost &&
    input.smtpUser &&
    input.hasSmtpPassword &&
    input.fromAddress
  );
  const resendReady = Boolean(input.hasResendApiKey && input.fromAddress);
  return {
    inboundReady: input.enabled && input.hasResendSigningSecret,
    replyReady: input.enabled && (smtpReady || resendReady),
    replyVia: smtpReady ? 'smtp' : resendReady ? 'resend' : null,
  };
}

// ------------------------------------------------------------
// Outbound message building (SMTP + Resend share the shape)
// ------------------------------------------------------------

export function generateMessageId(fromAddress: string): string {
  const domain = fromAddress.split('@')[1] || 'localhost';
  return `<${randomBytes(12).toString('hex')}.${Date.now()}@${domain}>`;
}

/** RFC 2047 encoded-word for non-ASCII header values (Bangla names/subjects). */
export function encodeHeaderValue(value: string): string {
  const clean = value.replace(/[\r\n]+/g, ' ').trim();
  if (/^[\x20-\x7e]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${Buffer.from(clean, 'utf8').toString('base64')}?=`;
}

export function formatFromHeader(
  fromName: string | null,
  fromAddress: string
): string {
  return fromName
    ? `${encodeHeaderValue(fromName)} <${fromAddress}>`
    : fromAddress;
}

export interface OutboundEmail {
  fromName: string | null;
  fromAddress: string;
  toAddress: string;
  subject: string;
  text: string;
  messageId: string;
  inReplyTo: string | null;
  references: string[];
  date: Date;
  // [CUSTOM EDIT] Attachments: files to send with the email.
  attachments?: { name: string; mime: string; content: Buffer }[];
}

/** Full RFC 5322 message for the SMTP DATA phase (CRLF, base64 body). */
export function buildSmtpMessage(email: OutboundEmail): string {
  const headers = [
    `From: ${formatFromHeader(email.fromName, email.fromAddress)}`,
    `To: ${email.toAddress}`,
    `Subject: ${encodeHeaderValue(email.subject)}`,
    `Date: ${email.date.toUTCString()}`,
    `Message-ID: ${email.messageId}`,
  ];
  if (email.inReplyTo) headers.push(`In-Reply-To: ${email.inReplyTo}`);
  const refs = [
    ...new Set([
      ...email.references,
      ...(email.inReplyTo ? [email.inReplyTo] : []),
    ]),
  ];
  if (refs.length) headers.push(`References: ${refs.join(' ')}`);
  const b64 = (buf: Buffer) =>
    buf.toString('base64').replace(/.{1,76}/g, '$&\r\n').trimEnd();
  const textPart = b64(Buffer.from(email.text, 'utf8'));
  const files = email.attachments ?? [];
  if (!files.length) {
    headers.push(
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: base64'
    );
    return `${headers.join('\r\n')}\r\n\r\n${textPart}\r\n`;
  }
  // [CUSTOM EDIT] Attachments: multipart/mixed with base64 parts.
  const boundary = `wacrm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  headers.push(
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`
  );
  const parts = [
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    textPart,
  ];
  for (const file of files) {
    const safeName = file.name.replace(/["\r\n]/g, '_').slice(0, 200);
    parts.push(
      `--${boundary}`,
      `Content-Type: ${file.mime}; name="${safeName}"`,
      'Content-Transfer-Encoding: base64',
      `Content-Disposition: attachment; filename="${safeName}"`,
      '',
      b64(file.content)
    );
  }
  parts.push(`--${boundary}--`, '');
  return `${headers.join('\r\n')}\r\n\r\n${parts.join('\r\n')}`;
}

/** SMTP transparency: lines starting with "." get an extra dot. */
export function dotStuff(message: string): string {
  return message.replace(/\r\n\./g, '\r\n..').replace(/^\./, '..');
}
