<!-- [CUSTOM — Angkon's fork] -->

# TikTok channel (Phase 2 #4)

TikTok DM inbox + DM keyword auto-reply inside the CRM, reusing
the channel-agnostic tables from the Facebook channel (migration
082, `channel = 'tiktok'`) plus migration 084. Phase 2 order:
**Facebook → Instagram → Website → TikTok** (Website still to
come; TikTok code was pulled forward at Angkon's instruction,
2026-12-26). **Code setup only** — backend connect waits for
TikTok to grant Business Messaging API access (data security &
privacy review, can take weeks, approval not guaranteed).

## What it does

- **Connections → TikTok** (owner/admin): connect a TikTok
  **Verified Business / Advanced Access** account —
  business_id (open_id) + @username + developer app ID + access
  token paste. Token AES-256-GCM encrypted at rest, never shown
  again. Webhook URL shown for registration; approval + setup
  steps listed in the panel.
- **Webhook** `POST /api/tiktok/webhook/<accountId>`:
  `TikTok-Signature` (`t=<unix>,s=<hex>`) verified against
  `TIKTOK_APP_SECRET` env — fail-closed, 5-minute replay window.
  Events: `im_receive_msg` (customer DM) stored + deduped;
  `im_send_msg` echoes and read receipts ignored.
- **TikTok page** (sidebar): conversation list + thread + reply
  box. Replies blocked server-side outside TikTok's **48h
  window**; sends go to the stored `conversation_id`
  (migration 084) via `/business/message/send/`.
- **DM keyword auto-reply**: keyword in an inbound DM → auto
  reply (e.g. customer writes "দাম" → price + COD info).
  Rules reuse `comment_automation_rules` with
  `channel = 'tiktok'`.
- **Contact creation**: a TikTok customer becomes a CRM contact
  keyed by `contacts.tiktok_id` (unique_identifier, migration
  084, unique per account, `phone = ''` — BSUID precedent, so
  WhatsApp broadcast never sees a fake number). Username
  display-only. Graceful while 084 is pending.

## What TikTok does NOT allow (built around, not claimed)

- **No comment-to-DM** for our region — comments cannot trigger
  DMs. Video captions should push viewers to DM or WhatsApp.
  (TikTok's Comment-to-Message exists only for accounts
  registered in Vietnam/Indonesia/Thailand.)
- **Customer must message first** — no cold DMs, ever.
- **48h window + count caps** (non-mutual followers): up to 10
  messages in the first 48h, unlimited for 48h after each
  customer reply, then 3 more until they write again. The CRM
  enforces the 48h block; TikTok enforces the counts.
- Not available for business accounts registered in the US,
  EEA, Switzerland or UK.

## Connect (later, after TikTok approval)

1. TikTok account → **Verified Business / Advanced Access**;
   set DMs to accept from everyone.
2. business-api.tiktok.com → register developer → create app →
   apply for **Business Messaging API** (security & privacy
   review; approval uncertain — Angkon's earlier TikTok app was
   rejected, so apply with a clear business use case + demo).
3. After approval: authorize the account (OAuth) → paste
   business_id + @username + app ID + access token in CRM
   **Connections → TikTok**.
4. Register webhook: `POST /business/webhook/update/` with
   `event_type: "DIRECT_MESSAGE"` and the webhook URL from
   Settings.
5. Hostinger env **`TIKTOK_APP_SECRET`** = app secret, redeploy.
   Cloudflare Access **bypass** for `/api/tiktok/webhook/*`.
6. Test: DM from another account → appears in TikTok page →
   reply; keyword DM → auto-reply; contact created.

## Files

- `logic.ts` — signature verify + DM payload parse; keyword
  matching shared from `../facebook-channel/`.
- `window.ts` — 48h reply-window rule (client-safe).
- `api.ts` — `/business/message/send/` text send.
- `sync.ts` — webhook ingest + auto-reply + contact creation
  (service role, account-scoped).
- `settings-panel.tsx`, `tiktok-page.tsx` — UI.
- API: `src/app/api/tiktok/{webhook/[accountId],settings,
  conversations,reply,rules}/route.ts`.
- Migrations: 082 (channel tables) + `084_tiktok_channel.sql`
  (contacts.tiktok_id/username +
  channel_conversations.external_conversation_id).

## Limitations

- Text only (image/video DMs recorded without content).
- One TikTok account per CRM account; access-token refresh
  (OAuth refresh_token flow) not built yet — reconnect manually
  when the token expires, until the connect phase.
- TikTok threads live on the TikTok page, not merged into the
  WhatsApp inbox yet.
- Nothing works until TikTok approves Business Messaging API
  access for the developer app — that is the gate, not the code.

## Test

Unit: `npx vitest run src/features/tiktok-channel/logic.test.ts`
(signature accept/reject/stale, DM parse, echo, 48h window,
keyword matching).
After merge + approval + connect: step 6 above.
