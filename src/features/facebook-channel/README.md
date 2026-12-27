<!-- [CUSTOM — Angkon's fork] -->

# Facebook channel (Phase 2 #1)

Messenger inbox + comment automation for a Facebook Page, inside
the CRM. Phase 2 order: **Facebook → Instagram → Website →
TikTok**; the database tables are channel-agnostic
(`channel_integrations`, `channel_conversations`,
`channel_messages`, `comment_automation_rules`, migration 082)
so the next three channels reuse this shape.

## What it does

- **Connections → Facebook** (owner/admin): connect a Page by
  pasting Page ID + long-lived Page access token. Token is
  AES-256-GCM encrypted at rest, never shown again. Webhook URL
  + verify token are shown for the Meta app setup.
- **Webhook** `POST /api/facebook/webhook/<accountId>`:
  `X-Hub-Signature-256` verified against `META_APP_SECRET` env
  (fail-closed when unset). GET answers Meta's verify challenge.
  Messenger messages and post comments (`feed` field) are
  stored; replays dedupe on external message/comment id.
- **Facebook page** (sidebar): conversation list + thread +
  reply box. Replies go through the Send API and are blocked
  server-side outside Meta's **24h window** (customer must
  message again first).
- **Comment automation**: rules = keyword + optional post ID +
  DM text + optional public reply. A matching comment gets a
  **private reply DM** (one per comment, within **7 days** —
  Meta's rule) and optionally a public comment reply.
  Post-specific rules win over any-post rules, so each
  post/video can have its own keyword (Angkon's standing rule:
  different keyword per video).

## Connect a Page (Angkon's steps, one time)

1. developers.facebook.com → **Create app** (type: Business) →
   add **Messenger** + **Webhooks** products.
2. Messenger → Settings → generate a **long-lived Page access
   token** for the Page. Paste Page ID + token in
   CRM **Connections → Facebook** → Connect.
3. Webhooks → Page → paste the **webhook URL + verify token**
   from Connections → Facebook; subscribe to **messages** and
   **feed** fields.
4. Hostinger env vars: set **`META_APP_SECRET`** (Meta app →
   Settings → Basic → App secret), redeploy.
5. Cloudflare Access: add a **bypass** for
   `/api/facebook/webhook/*` (same as WhatsApp/WooCommerce
   webhooks) or Meta can never reach the CRM.
6. Send the Page a test message + comment a rule keyword on a
   post; both should appear on the Facebook page.

## Permissions / App Review

- Own Page: works under **Standard Access** (app admins/
  developers/testers) — no review needed to start.
- Client Pages: **Meta App Review + Business Verification**
  required, permissions `pages_messaging`,
  `pages_manage_engagement`, `pages_read_engagement`
  (screencast per permission + privacy policy URL).
- API itself is **free**; Meta charges per message only on
  WhatsApp.

## Rules Meta enforces (built in)

- Free-form Messenger reply only within **24h** of the
  customer's last message.
- Comment-to-DM private reply: **one per comment, within 7
  days**. No cold DMs to people who never interacted.
- Page token expiry: long-lived Page tokens generally don't
  expire, but password/permission changes can invalidate them —
  reconnect in Connections if sends start failing.

## Files

- `logic.ts` — signature verify, payload parse, keyword match,
  window rules (pure, tested).
- `graph.ts` — Send API / private reply / public reply calls.
- `sync.ts` — webhook ingest + automation (service role,
  account-scoped).
- `settings-panel.tsx`, `facebook-page.tsx` — UI.
- API: `src/app/api/facebook/{webhook/[accountId],settings,
  conversations,reply,rules}/route.ts`.
- Migration: `supabase/migrations/082_facebook_channel.sql`
  (RLS: integrations admin-only + token column revoked;
  conversations/messages viewer-read/agent-write; rules
  viewer-read/admin-write).

## Limitations

- Text only for now (attachments/postbacks ignored, acked).
- One Page per account (same as one WhatsApp number).
- Facebook threads live on the Facebook page, not merged into
  the WhatsApp inbox yet — channel badge/filter there is a
  later Phase 2 step once Instagram lands.
- Contact link: conversations carry PSID + name; linking to a
  CRM contact (phone) is manual/future work (`contact_id`
  column is ready).

## Test

Unit: `npx vitest run src/features/facebook-channel/logic.test.ts`
(signature, parse fixtures, keyword/post matching, windows).
After merge + connect: test DM in → appears → reply within 24h;
comment keyword → DM received + public reply; wrong keyword →
nothing; Connections → Facebook shows last event.
