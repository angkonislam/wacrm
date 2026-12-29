# Email inbox — [CUSTOM — Angkon's fork]

Chatwoot-gap #5 (2026-12-27). Customer email as CRM threads,
next to WhatsApp/Facebook/Instagram/TikTok/Website. Migration **090** (PR #24, merged/live; no mailbox connected).
Registry: `CUSTOM-FEATURES.md` row 26.

## What is live-ready vs stub (honest status)

| Path                                          | Status                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Resend inbound webhook** (`email.received`) | ✅ Live-ready code: Svix signature verified fail-closed, metadata stored, body/headers fetched via `GET /emails/receiving/{id}`, threading, contact upsert, dedupe on provider id. Needs Angkon's Resend domain/webhook/key + Cloudflare Access bypass (below) — **no real mailbox connected yet, no real email sent/received in testing.**                                                                                                                                   |
| **Reply via SMTP**                            | ✅ Built-in minimal SMTP client (`smtp.ts`, node:net/tls only — nodemailer is not in deps): implicit TLS (465) or STARTTLS (587, credentials never in plain text), AUTH LOGIN, plain-text, In-Reply-To/References. No attachments/HTML.                                                                                                                                                                                                                                       |
| **Reply via Resend API**                      | ✅ `POST /emails` with saved key or `RESEND_API_KEY` env. Used when SMTP is not fully configured.                                                                                                                                                                                                                                                                                                                                                                             |
| **IMAP fetch / polling**                      | ❌ **Removed 2026-12-27** (cleanup). It was only ever a stub — no IMAP library in deps, sync never implemented — yet the settings UI/API stored an IMAP password. The IMAP fields, password storage and `POST /api/email/sync` 501 stub are gone; inbound is Resend-only. Migration 090's `imap_*` + `last_sync_at` columns remain in the DB, unused and never read/written (no drop migration); saving email settings wipes any previously stored `imap_password_encrypted`. |
| Attachments                                   | ⚠️ Not downloaded/stored. Attachment metadata count is parsed from the webhook; files stay in Resend (receiving log expires — check Resend plan limits).                                                                                                                                                                                                                                                                                                                      |
| New outbound email (not a reply)              | ❌ Not in this feature — replies only, inside an existing thread.                                                                                                                                                                                                                                                                                                                                                                                                             |

## How it works

- **Connections → Email** (owner/admin): From address/name; Resend
  webhook URL + signing secret + API key; SMTP host/port/user/
  secure/password; enable/disable; disconnect (removes all secrets); connection
  status badges (inbound ready / replies via smtp|resend),
  last event + last error; setup steps incl. Cloudflare Access.
- **Secrets**: SMTP password, Resend signing secret and
  API key are encrypted at rest with the existing
  `ENCRYPTION_KEY` helper (`src/lib/whatsapp/encryption.ts`),
  stored in `email_settings.*_encrypted` columns that are
  **never granted to `authenticated`** (migration 090, 082
  pattern). No API ever returns plaintext or ciphertext — only
  `has*` booleans + a fixed `••••••••` mask. Blank field on
  save keeps the saved secret; Clear removes one. Secrets are
  **never exported in Backup**: `email_settings` is not in the
  export table list, `stripSecrets` drops password/secret/
  api_key keys, and the exclusion is named in the export.
- **Inbound**: Resend POSTs metadata-only `email.received` to
  `/api/email/webhook/<accountId>` → signature verified against
  the saved signing secret (5-minute timestamp tolerance,
  fail-closed: no secret / disabled / bad signature stores
  nothing) → body + headers fetched with the Resend API key
  (saved, else `RESEND_API_KEY` env; needs **Full access** —
  a Sending-only key cannot read received mail). Without a key
  the email is still stored (subject/sender/thread) marked
  `resend_metadata_only` and the UI explains the missing body.
- **Threads**: `channel_conversations` with `channel='email'`
  (082 tables, check extended in 090), one conversation per
  thread: `customer_email` + `subject` columns,
  `external_user_id` = sender+normalized-subject thread key.
  Threading prefers Message-ID: inbound `In-Reply-To`/
  `References` are matched against stored
  `channel_messages.email_message_id`; subject key is the
  fallback. Replies set `Re:` subject (single prefix),
  `In-Reply-To` = last inbound Message-ID, `References` chain,
  and a generated Message-ID on the From domain.
- **Contacts**: upsert by email (`contacts.email` exists since
  001; 090 adds a `lower(email)` index — deliberately not
  unique, live duplicates must not break the migration).
  Email-only contacts get `phone=''` (IG/TikTok precedent) so
  WhatsApp broadcast never sees a fake number. Existing
  contact with that email is linked, name filled if empty.
- **Email inbox page** (sidebar): thread list (sender, subject,
  snippet, unread), thread view with subject header, reply box
  with canned `/` picker. Reply is **blocked until the mailbox
  is configured + enabled** (server returns 409
  `mailbox_not_configured` before any send attempt; nothing is
  sent or stored as sent). A failed send is stored
  `status='failed'` in the thread + `last_error` in Connections → Email.
- **Roles**: settings owner/admin; reply agent+; viewer
  read-only (opening a thread does not clear unread for
  viewer). RLS: `email_settings` admin-only, channel tables
  keep the 082 viewer-read/agent-write policies.
- **SSRF guard**: admin-supplied SMTP host is rejected if
  loopback/private/link-local, literally and after DNS
  resolution, before dialing. Residual DNS-rebinding TOCTOU
  is accepted for this single-tenant admin-only setting.
- **Pre-migration**: settings/inbox show a pending-migration
  state; webhook returns 503 so Resend retries after 090
  lands. PR previews share the live DB — do not connect a real
  mailbox or send real email from a preview.

## Go-live checklist (Angkon, after merge approval)

1. Resend: verify domain, turn ON receiving. ⚠️ Receiving on
   the root domain routes **all** its mail to Resend — prefer
   a subdomain (e.g. `mail.miyardokan.com`) if the root
   mailbox must keep working. Add the MX record Resend shows.
2. Resend → Webhooks: add the URL from Connections → Email,
   subscribe `email.received`, paste its signing secret.
3. Resend API key with **Full access** → paste in Connections → Email
   (or `RESEND_API_KEY` env in Hostinger).
4. Cloudflare Access bypass for `/api/email/webhook/*`
   (signature is the lock, same as other webhooks).
5. From address on a verified domain (Resend sending) or
   matching the SMTP mailbox; Save → Enabled on.
6. Test: send mail to the receiving address → appears in
   Email inbox, contact created/linked → reply → arrives in
   the same thread in the customer's mailbox.

## Files

- `logic.ts` (+ tests) — address/subject/thread parsing, Svix
  verification, Resend event parsing, secret masking, config
  validation/SSRF guard, SMTP message building.
- `sync.ts` — settings load/present, Resend fetch/send,
  ingest + threading + contact upsert, reply dispatch.
- `smtp.ts` — minimal SMTP sender.
- `settings-panel.tsx`, `email-page.tsx` — UI.
- Routes: `src/app/api/email/{settings,webhook/[accountId],
conversations,reply}/route.ts`,
  `src/app/(dashboard)/email/page.tsx`.
- Migration: `supabase/migrations/090_email_inbox.sql`.

## Tests

`npx vitest run src/features/email-inbox/logic.test.ts` —
webhook signature (valid/tampered/stale/missing), threading
parse, address parsing, secret masking, config/SSRF, SMTP
message building. No real mailbox, no real email.


## Brevo inbound (added 2026-12-29)

Same endpoint, second provider: Brevo inbound parsing POSTs
`inboundEmailProcessed` with `items[]` (full body inline) to
`/api/email/webhook/<accountId>?provider=brevo`. Auth is a shared
secret from the `BREVO_INBOUND_SECRET` env var (Hostinger), sent as
`Authorization: Bearer <secret>` (preferred), `x-brevo-secret`, or
`?secret=<secret>` if the Brevo form only allows a URL. Fail-closed
when the env var is unset. Conversations/contacts/threading/dedupe
(`brevo:<Uuid>`) reuse the Resend ingest path; Resend keeps working
unchanged. Mailbox must be enabled in Connections → Email.


## Compose (2026-12-29)

**Compose** button (top of the Email list, agent+) opens a new-email
dialog: To = search contacts that have an email, or type any address
(`Name <a@b.com>` also works); Subject + Message (canned `/` picker
included). Sends via the configured mailbox — Brevo SMTP when set,
else Resend — From the saved address (live: support@miyardokan.com).
The sent mail is stored as an email conversation with its Message-ID,
so the customer's reply threads back into the same CRM thread.
Same recipient + same subject reuses the existing thread. Viewer
read-only; unconfigured mailbox blocks sending with an explanation;
a failed send is stored `failed` in the thread. No attachments yet.
API: `POST /api/email/compose`, contact search `GET /api/email/compose?q=`.
