<!-- [CUSTOM — Angkon's fork] -->

# Instagram channel (Phase 2 #2)

Instagram DM inbox + comment automation inside the CRM, reusing
the channel-agnostic tables from the Facebook channel (migration
082, `channel = 'instagram'`) plus migration 083. Phase 2 order:
**Facebook → Instagram → Website → TikTok**. Code setup only —
backend connect (Meta app/token/webhook) is deferred together
with Facebook, at Angkon's instruction (2026-12-26).

## What it does

- **Connections → Instagram** (owner/admin): connect an Instagram
  **professional (Business/Creator)** account linked to a
  Facebook Page — IG account ID + @username + linked Page ID +
  long-lived **Page** access token paste. Token AES-256-GCM
  encrypted at rest, never shown again. Webhook URL + verify
  token shown for the Meta app setup.
- **Webhook** `POST /api/instagram/webhook/<accountId>`:
  `X-Hub-Signature-256` verified against `META_APP_SECRET` env
  (fail-closed, same app secret as Facebook). GET answers Meta's
  verify challenge. Events stored, replays dedupe:
  - **DMs** (`messaging[]`)
  - **Story replies** (`message.reply_to.story`) and **story
    mentions** (attachment type `story_mention`)
  - **Comments** on posts/Reels (`changes[]` field `comments`)
  - **Mentions** (`changes[]` field `mentions`) — recorded as
    last-event only; Meta gives no DM path for mentions.
- **Instagram page** (sidebar): conversation list + thread +
  reply box. Replies are blocked server-side outside Meta's
  **24h window**.
- **Comment automation**: keyword + optional media ID (different
  keyword per post/Reel — Angkon's standing rule; media-specific
  wins) → **private-reply DM** (one per comment, 7 days) +
  optional public reply (`/{comment-id}/replies`).
- **Contact creation**: an IG customer becomes a CRM contact
  keyed by `contacts.instagram_id` (migration 083, unique per
  account, `phone = ''` — migration 040 BSUID precedent, so
  WhatsApp broadcast never sees a fake number) and the
  conversation links to it. Username stored display-only.
  Graceful while 083 is pending (contact step skipped).

## Connect (later, together with Facebook backend)

1. Instagram → switch to **Business/Creator**, link to the
   Facebook Page (Meta Accounts Centre).
2. developers.facebook.com → same Business app → add
   **Instagram** + **Webhooks** products. Generate the linked
   Page's long-lived token; paste IG account ID + username +
   Page ID + token in CRM **Connections → Instagram**.
3. Webhooks → Instagram → paste webhook URL + verify token;
   subscribe **messages**, **comments**, **mentions**.
4. Hostinger env **`META_APP_SECRET`** (same as Facebook),
   redeploy. Cloudflare Access **bypass** for
   `/api/instagram/webhook/*`.
5. Test: DM in → appears → reply; Reel comment keyword → DM +
   public reply; story reply → appears in inbox.

## Permissions / App Review

- Own account: **Standard Access**, no review to start.
- Client accounts: **App Review + Business Verification** —
  `instagram_basic`, `instagram_manage_messages`,
  `instagram_manage_comments`.
- API is **free** (Meta charges per message only on WhatsApp).

## Rules Meta enforces (built in)

- Free-form DM reply only within **24h** of the customer's last
  message/comment/story interaction.
- Comment-to-DM private reply: **one per comment, within 7
  days**. No cold DMs.
- Personal IG accounts cannot use the API at all.

## Files

- `logic.ts` — payload parse (DM/story/comment/mention);
  signature/keyword/window shared from `../facebook-channel/`.
- `graph.ts` — DM send / private reply / public reply calls.
- `sync.ts` — webhook ingest + automation + contact creation
  (service role, account-scoped).
- `settings-panel.tsx`, `instagram-page.tsx` — UI.
- API: `src/app/api/instagram/{webhook/[accountId],settings,
  conversations,reply,rules}/route.ts`.
- Migrations: 082 (channel tables) + `083_instagram_channel.sql`
  (contacts.instagram_id/username + linked Page ID column).

## Limitations

- Text only (media attachments recorded without content).
- One IG account per CRM account.
- Instagram threads live on the Instagram page, not merged into
  the WhatsApp inbox yet.
- IG-only contacts have no phone until staff adds one; they are
  excluded from WhatsApp broadcast by having `phone = ''`
  (audience code must keep tolerating empty phone — BSUID
  contacts already rely on this).

## Test

Unit: `npx vitest run src/features/instagram-channel/logic.test.ts`
(parse fixtures: DM, story reply/mention, Reel comment, own
comment/echo, mention, keyword-per-media matching).
After merge + connect: steps 5 above.
