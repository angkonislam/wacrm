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
