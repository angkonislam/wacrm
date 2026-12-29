<!-- [CUSTOM — Angkon's fork] -->
# Attachments (all channels)

Image/file send + receive for Facebook, Instagram, Website
chat, Email, and TikTok (best-effort). WhatsApp already had
media upstream.

## How it works
- Migration 098: `channel_messages.attachments` JSONB
  `[{name, mime, size, url, kind}]`; chat-media bucket mime
  list widened (gif/zip/csv).
- Files live in the private `chat-media` bucket under
  `account-<id>/…`; CRM shows them via the auth-gated
  `/api/media` proxy. External fetchers (Meta, website
  visitor) get short-lived signed URLs server-side.
- Agent: 📎 picker in every channel composer (+ email
  compose), max 5 files, 10 MB each, image/video/audio/
  pdf/doc/xls/ppt/zip/txt/csv. Attachment-only messages OK
  (email compose still needs subject + body text).
- Inbound FB/IG: webhook attachments parsed and mirrored to
  storage (provider URLs expire); mirror failure keeps the
  provider URL. Outbound: Meta attachment message per file.
- Website: visitor 📎 upload (multipart, rate-limited,
  contact gate respected) + agent files shown in widget via
  signed URLs.
- Email: reply/compose attachments via SMTP multipart/mixed
  or Resend API. Inbound: Brevo download needs
  `BREVO_API_KEY` env; without it, metadata chip only and
  the file stays in Gmail. Resend download_url fetched when
  present.
- TikTok: inbound media URL extraction is best-effort
  (payload varies); outbound image send attempted, falling
  back to a signed-link text message so the customer still
  gets the file. Real behaviour depends on TikTok approval.

## Test
`npx vitest run src/features/attachments src/features/email-inbox`
plus channel logic tests. Live: dummy image each channel
after merge + deploy; check desktop + mobile widths.

## API / data shapes (for future mobile + desktop apps)

### Attachment object (everywhere, JSON)
```json
{
  "name": "photo.jpg",
  "mime": "image/jpeg",
  "size": 123456,
  "url": "/api/media/chat-media/account-<accountId>/…-photo.jpg",
  "kind": "image"
}
```
- `kind`: `image | video | audio | file` (derived from mime).
- `url`: CRM-auth proxy path for stored files; provider URL
  for unmirrored inbound; `null` = metadata only.
- Stored as `channel_messages.attachments` JSONB array
  (max 5, 10 MB each). Conversation APIs return it as
  `messages[].attachments` unchanged.
- Native apps: render `kind=image` as thumbnail opening
  `url` with the CRM session/auth header; other kinds as a
  file chip (name + size) downloading `url`.

### Send (agent, all channels)
`POST /api/{facebook|instagram|tiktok|website}/reply`
```json
{ "conversationId": "uuid", "text": "optional",
  "attachments": [ <attachment object> ] }
```
`POST /api/email/reply` — same body.
`POST /api/email/compose`
```json
{ "to": "a@b.com", "subject": "…", "text": "…",
  "attachments": [ <attachment object> ] }
```
Upload first to Supabase Storage bucket `chat-media`, path
`account-<accountId>/<timestamp>-<name>` (account-scoped RLS),
then pass the proxy URL above. Server rejects any URL that
is not an own chat-media proxy path, unknown mime, >10 MB,
or >5 files (`400`). Text may be empty when attachments exist
(email compose still requires subject + body).

### Website visitor
- Upload: `POST /api/website/widget/<siteKey>`
  `multipart/form-data` fields `visitorId`, `file`
  → `{ ok, attachment }` (contact gate + rate limit apply).
- Send: same endpoint JSON
  `{ action:"message", visitorId, text, attachments:[…] }`
  (attachment URLs must belong to the site's account).
- Poll: `GET …?visitorId=…` → `messages[].attachments`
  with **signed** URLs (visitor has no CRM auth).

### Inbound provider mapping
- FB/IG webhook `message.attachments[]`
  (`type` + `payload.url`) → mirrored to chat-media.
- TikTok: media URL fields extracted best-effort.
- Email Brevo `Attachments[]`
  (`Name/ContentType/ContentLength/DownloadToken`) →
  downloaded via Brevo API when `BREVO_API_KEY` env is set,
  else metadata-only. Resend `attachments[]`
  (`filename/content_type/download_url`) fetched directly.
- Outbound: FB/IG Meta attachment message per file;
  TikTok IMAGE attempt → signed-link text fallback;
  Email SMTP `multipart/mixed` / Resend `attachments[]`
  base64; Website stored + signed on poll.

### Limits
5 files/message, 10 MB/file, mime allowlist in
`logic.ts` (`ALLOWED_MIME_TYPES`). Storage: private
`chat-media` bucket (Supabase free 1 GB total).

### Quick Look preview (2026-12-29)
`AttachmentList` (shared by FB/IG/TikTok/Website/Email)
opens image/video in an in-CRM lightbox: zoom toggle,
prev/next across the message's viewable attachments,
download, open-original, Esc/backdrop close. Video and
audio also play inline in the bubble; other files stay
chips. Broken/unrenderable images (e.g. HEIC in some
browsers) fall back to a download chip. The website
widget mirrors this for visitors with a full-page overlay
(`openLook` in `public/chat-widget.js`). UI only — the
attachment JSON shape above is unchanged, so future
mobile/desktop apps reuse the same data.


## Voice messages (2026-12-29)
- Inbound FB/IG/TikTok/Website/Email audio shows Messenger-style voice bubble (round play/pause, progress, duration).
- Composer mic button (all channels + Email): browser MediaRecorder (free), preview, stage as audio attachment, send via existing channel send path. Chrome/Android WebM/Opus, Safari MP4/M4A. Meta may reject exotic audio type; then it still sends as attachment/link fallback per channel.
- Audio mimes: mpeg, ogg, mp4/m4a, aac, webm, amr, wav (migration 100 bucket widen). Data shape unchanged for future mobile/desktop apps.
